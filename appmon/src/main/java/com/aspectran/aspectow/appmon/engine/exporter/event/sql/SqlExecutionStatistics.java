/*
 * Copyright (c) 2020-present The Aspectran Project
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package com.aspectran.aspectow.appmon.engine.exporter.event.sql;

import com.aspectran.utils.Assert;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.LongAccumulator;
import java.util.concurrent.atomic.LongAdder;

/**
 * Cumulative, lock-free SQL execution and connection acquisition statistics
 * for a single {@code DataSource}.
 */
public class SqlExecutionStatistics {

    private final String name;

    private final LongAdder executions = new LongAdder();

    private final LongAdder failures = new LongAdder();

    private final LongAdder slowExecutions = new LongAdder();

    private final LongAdder timedExecutions = new LongAdder();

    private final LongAdder totalElapsedNanos = new LongAdder();

    private final LongAccumulator maxElapsedNanos = new LongAccumulator(Math::max, 0L);

    private final LongAdder connectionAcquires = new LongAdder();

    private final LongAdder connectionFailures = new LongAdder();

    private final LongAdder totalAcquireNanos = new LongAdder();

    private volatile long slowThresholdNanos;

    /**
     * Creates statistics with the given name and slow query threshold.
     * @param name the statistics identifier
     * @param slowThresholdMillis threshold in milliseconds above which a query is counted as slow
     */
    public SqlExecutionStatistics(@NonNull String name, long slowThresholdMillis) {
        Assert.hasLength(name, "name must not be empty");
        this.name = name;
        setSlowThresholdMillis(slowThresholdMillis);
    }

    /**
     * Returns the registry name of this statistics instance.
     * @return the statistics name
     */
    public String getName() {
        return name;
    }

    /**
     * Sets the slow query threshold in milliseconds (non-positive to disable).
     * @param slowThresholdMillis slow query threshold in milliseconds
     */
    public void setSlowThresholdMillis(long slowThresholdMillis) {
        this.slowThresholdNanos = (slowThresholdMillis > 0 ?
                TimeUnit.MILLISECONDS.toNanos(slowThresholdMillis) : -1L);
    }

    /**
     * Records a JDBC connection acquisition event.
     * @param acquireNanos time spent waiting for the connection in nanoseconds
     * @param failed whether acquiring the connection failed
     */
    public void recordConnectionAcquire(long acquireNanos, boolean failed) {
        connectionAcquires.increment();
        if (acquireNanos > 0) {
            totalAcquireNanos.add(acquireNanos);
        }
        if (failed) {
            connectionFailures.increment();
        }
    }

    /**
     * Records a SQL execution event.
     * @param commandType the SQL command type
     * @param elapsedNanos execution duration in nanoseconds, or {@code -1} if unavailable
     * @param failed whether execution failed
     */
    public void recordSql(@Nullable SqlCommandType commandType, long elapsedNanos, boolean failed) {
        executions.increment();
        if (failed) {
            failures.increment();
        }
        if (elapsedNanos >= 0) {
            timedExecutions.increment();
            totalElapsedNanos.add(elapsedNanos);
            maxElapsedNanos.accumulate(elapsedNanos);
            long threshold = this.slowThresholdNanos;
            if (threshold > 0 && elapsedNanos >= threshold) {
                slowExecutions.increment();
            }
        }
    }

    /**
     * Returns a point-in-time snapshot without resetting the interval peak latency.
     * @return the statistics snapshot
     */
    public Snapshot snapshot() {
        return createSnapshot(maxElapsedNanos.get());
    }

    /**
     * Returns a point-in-time snapshot and resets the interval peak latency.
     * Intended to be called by a single periodic metric reader consumer.
     * @return the statistics snapshot with interval peak latency
     */
    public Snapshot snapshotAndResetMax() {
        return createSnapshot(maxElapsedNanos.getThenReset());
    }

    @NonNull
    private Snapshot createSnapshot(long maxNanos) {
        return new Snapshot(
                System.currentTimeMillis(),
                executions.sum(),
                failures.sum(),
                slowExecutions.sum(),
                timedExecutions.sum(),
                totalElapsedNanos.sum(),
                maxNanos,
                connectionAcquires.sum(),
                connectionFailures.sum(),
                totalAcquireNanos.sum()
        );
    }

    /**
     * Immutable snapshot of {@link SqlExecutionStatistics} counters at a point in time.
     */
    public record Snapshot(
            long timestamp,
            long executions,
            long failures,
            long slowExecutions,
            long timedExecutions,
            long totalElapsedNanos,
            long maxElapsedNanos,
            long connectionAcquires,
            long connectionFailures,
            long totalAcquireNanos) {
    }

    /**
     * Name-based registry allowing metric readers to locate statistics instances
     * without depending on data source configuration beans directly.
     */
    public static final class Registry {

        private static final ConcurrentMap<String, SqlExecutionStatistics> instances = new ConcurrentHashMap<>();

        private Registry() {
        }

        /**
         * Registers a new {@link SqlExecutionStatistics} instance under {@code name},
         * replacing any stale instance with the same name.
         * @param name the statistics name
         * @param slowThresholdMillis slow query threshold in milliseconds
         * @return the registered statistics instance
         */
        @NonNull
        public static SqlExecutionStatistics register(@NonNull String name, long slowThresholdMillis) {
            Assert.hasLength(name, "name must not be empty");
            SqlExecutionStatistics stats = new SqlExecutionStatistics(name, slowThresholdMillis);
            instances.put(name, stats);
            return stats;
        }

        /**
         * Finds the statistics instance registered under the exact {@code name}.
         * @param name the statistics name
         * @return the statistics instance, or {@code null} if not registered
         */
        @Nullable
        public static SqlExecutionStatistics find(@Nullable String name) {
            return (name != null ? instances.get(name) : null);
        }

        /**
         * Finds all statistics instances whose names start with {@code namePrefix}.
         * @param namePrefix the prefix to match
         * @return matching statistics instances
         */
        @NonNull
        public static Collection<SqlExecutionStatistics> findAll(@NonNull String namePrefix) {
            List<SqlExecutionStatistics> result = new ArrayList<>();
            for (SqlExecutionStatistics stats : instances.values()) {
                if (stats.getName().startsWith(namePrefix)) {
                    result.add(stats);
                }
            }
            return result;
        }

        /**
         * Removes the given statistics instance if it is still registered under {@code name}.
         * @param name the statistics name
         * @param stats the instance to remove
         */
        public static void release(@Nullable String name, @Nullable SqlExecutionStatistics stats) {
            if (name != null && stats != null) {
                instances.remove(name, stats);
            }
        }

    }

}
