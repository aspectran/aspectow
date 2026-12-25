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
package com.aspectran.aspectow.appmon.engine.exporter.metric.jdbc;

import com.aspectran.aspectow.appmon.engine.config.MetricInfo;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterManager;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlExecutionStatistics;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlExecutionStatistics.Snapshot;
import com.aspectran.aspectow.appmon.engine.exporter.metric.AbstractMetricReader;
import com.aspectran.aspectow.appmon.engine.exporter.metric.MetricData;
import com.aspectran.aspectow.appmon.engine.exporter.metric.MetricReader;
import com.aspectran.utils.StringUtils;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

/**
 * A {@link MetricReader} for reporting interval SQL execution rate (QPS), latency,
 * connection acquisition wait time, slow query count, and error count from
 * {@link SqlExecutionStatistics.Registry}.
 *
 * <p>Because this reader consumes interval deltas and resets peak latency on each
 * read, {@code sampleInterval} and {@code exportInterval} should be configured with
 * the same value.</p>
 */
public class SqlStatisticsMetricReader extends AbstractMetricReader {

    private static final Logger logger = LoggerFactory.getLogger(SqlStatisticsMetricReader.class);

    private String statisticsPattern;

    private boolean prefixMatch;

    private String exactOrPrefix;

    private final Map<String, Snapshot> prevSnapshots = new HashMap<>();

    private long lastSampleNanos;

    private double lastEmittedQps = -1.0;

    private MetricData lastMetricData;

    /**
     * Instantiates a new {@code SqlStatisticsMetricReader}.
     * @param exporterManager the exporter manager
     * @param metricInfo the metric configuration
     */
    public SqlStatisticsMetricReader(
            @NonNull ExporterManager exporterManager,
            @NonNull MetricInfo metricInfo) {
        super(exporterManager, metricInfo);
    }

    @Override
    public void init() throws Exception {
        if (!getMetricInfo().hasParameters() || !getMetricInfo().getParameters().hasValue("statistics")) {
            throw new IllegalArgumentException("Missing value of required parameter: statistics");
        }
        String pattern = getMetricInfo().getParameters().getString("statistics");
        if (!StringUtils.hasText(pattern)) {
            throw new IllegalArgumentException("Parameter 'statistics' must not be empty");
        }
        this.statisticsPattern = pattern.trim();
        if (this.statisticsPattern.endsWith(".*")) {
            this.prefixMatch = true;
            this.exactOrPrefix = this.statisticsPattern.substring(0, this.statisticsPattern.length() - 2);
        } else if (this.statisticsPattern.endsWith("*")) {
            this.prefixMatch = true;
            this.exactOrPrefix = this.statisticsPattern.substring(0, this.statisticsPattern.length() - 1);
        } else {
            this.prefixMatch = false;
            this.exactOrPrefix = this.statisticsPattern;
        }

        int sampleInterval = getMetricInfo().getSampleInterval();
        int exportInterval = getMetricInfo().getExportInterval();
        if (sampleInterval > 0 && exportInterval > 0 && sampleInterval != exportInterval) {
            logger.warn("Metric '{}' uses SqlStatisticsMetricReader with sampleInterval={} and exportInterval={}; " +
                    "set both to the same value so interval deltas are not discarded",
                    getMetricInfo().getMetricId(), sampleInterval, exportInterval);
        }
    }

    @Override
    public synchronized void start() throws Exception {
        prevSnapshots.clear();
        lastSampleNanos = System.nanoTime();
        lastEmittedQps = -1.0;
        lastMetricData = null;
        for (SqlExecutionStatistics stats : resolveStatistics()) {
            prevSnapshots.put(stats.getName(), stats.snapshotAndResetMax());
        }
    }

    @Override
    public synchronized void stop() {
        prevSnapshots.clear();
        lastSampleNanos = 0L;
        lastEmittedQps = -1.0;
        lastMetricData = null;
    }

    @Override
    public synchronized MetricData getMetricData(boolean greater) {
        // Ignore 'greater' because this reader reports interval rates rather than cumulative highs
        long nowNanos = System.nanoTime();
        if (lastMetricData != null && lastSampleNanos > 0L && (nowNanos - lastSampleNanos) < 100_000_000L) {
            return lastMetricData;
        }
        SampleResult result = sample(nowNanos);
        if (result == null) {
            return lastMetricData;
        }
        lastEmittedQps = result.qps;
        lastMetricData = result.metricData;
        return lastMetricData;
    }

    @Override
    public synchronized MetricData getMetricDataIfChanged() {
        long nowNanos = System.nanoTime();
        SampleResult result = sample(nowNanos);
        if (result == null) {
            return null;
        }
        if (result.deltaExecutions == 0L && result.deltaAcquires == 0L &&
                lastEmittedQps == 0.0 && lastMetricData != null) {
            return null;
        }
        lastEmittedQps = result.qps;
        lastMetricData = result.metricData;
        return lastMetricData;
    }

    @Override
    public synchronized boolean hasChanges() {
        Collection<SqlExecutionStatistics> targets = resolveStatistics();
        if (targets.isEmpty()) {
            return false;
        }
        if (lastEmittedQps < 0.0 || lastEmittedQps > 0.0) {
            return true;
        }
        for (SqlExecutionStatistics stats : targets) {
            Snapshot cur = stats.snapshot();
            Snapshot prev = prevSnapshots.get(stats.getName());
            if (prev == null || cur.executions() > prev.executions() ||
                    cur.connectionAcquires() > prev.connectionAcquires()) {
                return true;
            }
        }
        return false;
    }

    @Nullable
    private SampleResult sample(long nowNanos) {
        Collection<SqlExecutionStatistics> targets = resolveStatistics();
        if (targets.isEmpty()) {
            return null;
        }

        long elapsedNanos = (lastSampleNanos > 0L ? nowNanos - lastSampleNanos : 0L);
        lastSampleNanos = nowNanos;
        double seconds = (elapsedNanos > 0L ? elapsedNanos / 1_000_000_000.0 : 0.0);

        long deltaExecutions = 0L;
        long deltaFailures = 0L;
        long deltaSlow = 0L;
        long deltaTimed = 0L;
        long deltaTotalElapsedNanos = 0L;
        long peakMaxNanos = 0L;
        long deltaAcquires = 0L;
        long deltaTotalAcquireNanos = 0L;

        for (SqlExecutionStatistics stats : targets) {
            Snapshot cur = stats.snapshotAndResetMax();
            Snapshot prev = prevSnapshots.put(stats.getName(), cur);
            if (prev == null) {
                continue;
            }
            if (cur.executions() < prev.executions() || cur.connectionAcquires() < prev.connectionAcquires()) {
                // Counter was reset (e.g. context reload); treat this interval as 0 and re-baseline
                continue;
            }
            deltaExecutions += (cur.executions() - prev.executions());
            deltaFailures += (cur.failures() - prev.failures());
            deltaSlow += (cur.slowExecutions() - prev.slowExecutions());
            deltaTimed += (cur.timedExecutions() - prev.timedExecutions());
            deltaTotalElapsedNanos += Math.max(0L, cur.totalElapsedNanos() - prev.totalElapsedNanos());
            if (cur.maxElapsedNanos() > peakMaxNanos) {
                peakMaxNanos = cur.maxElapsedNanos();
            }
            deltaAcquires += (cur.connectionAcquires() - prev.connectionAcquires());
            deltaTotalAcquireNanos += Math.max(0L, cur.totalAcquireNanos() - prev.totalAcquireNanos());
        }

        double qps = (seconds > 0.0 && deltaExecutions > 0L)
                ? Math.round((deltaExecutions / seconds) * 10.0) / 10.0
                : 0.0;
        double maxMs = Math.round((peakMaxNanos / 1_000_000.0) * 10.0) / 10.0;

        MetricData data = new MetricData(getMetricInfo())
                .setFormat("{qps}/s")
                .putData("qps", qps)
                .putData("maxMs", maxMs)
                .putData("slow", deltaSlow)
                .putData("errors", deltaFailures);

        if (deltaTimed > 0L) {
            double avgMs = Math.round(((double) deltaTotalElapsedNanos / deltaTimed / 1_000_000.0) * 10.0) / 10.0;
            data.putData("avgMs", avgMs);
        }
        if (deltaAcquires > 0L) {
            double poolWaitMs = Math.round(((double) deltaTotalAcquireNanos / deltaAcquires / 1_000_000.0) * 10.0) / 10.0;
            data.putData("poolWaitMs", poolWaitMs);
        }

        return new SampleResult(qps, deltaExecutions, deltaAcquires, data);
    }

    @NonNull
    private Collection<SqlExecutionStatistics> resolveStatistics() {
        if (prefixMatch) {
            if (this.statisticsPattern.endsWith(".*")) {
                Collection<SqlExecutionStatistics> matched = SqlExecutionStatistics.Registry.findAll(exactOrPrefix + ".");
                SqlExecutionStatistics exact = SqlExecutionStatistics.Registry.find(exactOrPrefix);
                if (exact != null && !matched.contains(exact)) {
                    matched.add(exact);
                }
                return matched;
            }
            return SqlExecutionStatistics.Registry.findAll(exactOrPrefix);
        }
        SqlExecutionStatistics single = SqlExecutionStatistics.Registry.find(exactOrPrefix);
        return (single != null ? Collections.singletonList(single) : Collections.emptyList());
    }

    private record SampleResult(double qps, long deltaExecutions, long deltaAcquires, MetricData metricData) {
    }

}
