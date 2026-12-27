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
package com.aspectran.aspectow.appmon.engine.exporter.event.activity;

import com.aspectran.aspectow.appmon.engine.config.SqlProfilingConfig;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlCommandType;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlExecutionListener;
import com.aspectran.utils.json.JsonBuilder;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Request-scoped collector for SQL executions and connection acquisitions.
 * Accessed exclusively by the request thread between {@code before} and {@code after}
 * advices; not thread-safe.
 */
final class ActivitySqlCollector implements SqlExecutionListener {

    private final SqlProfilingConfig config;

    private final long slowSqlNanos;

    private final boolean captureParams;

    private final Tally tally = new Tally();

    private final Map<String, StatementGroup> groups = new HashMap<>();

    private final StatementGroup others = new StatementGroup(null, null, SqlCommandType.OTHER);

    ActivitySqlCollector(@NonNull SqlProfilingConfig config) {
        this(config, false);
    }

    ActivitySqlCollector(@NonNull SqlProfilingConfig config, boolean captureParams) {
        this.config = config;
        long slowMillis = config.getSlowSqlMillis();
        this.slowSqlNanos = (slowMillis > 0 ? TimeUnit.MILLISECONDS.toNanos(slowMillis) : Long.MAX_VALUE);
        this.captureParams = captureParams;
    }

    @Override
    public void onConnectionAcquired(long acquireNanos, boolean failed) {
        onConnectionAcquired(acquireNanos, failed, null);
    }

    @Override
    public void onConnectionAcquired(long acquireNanos, boolean failed, @Nullable String errorMessage) {
        tally.addConnectionAcquire(acquireNanos, failed, errorMessage);
    }

    @Override
    public void onSqlExecuted(SqlCommandType commandType,
                              @Nullable String statementId,
                              @Nullable String sql,
                              long elapsedNanos,
                              int batchSize,
                              boolean failed) {
        onSqlExecuted(commandType, statementId, sql, elapsedNanos, batchSize, failed, null);
    }

    @Override
    public void onSqlExecuted(SqlCommandType commandType,
                              @Nullable String statementId,
                              @Nullable String sql,
                              long elapsedNanos,
                              int batchSize,
                              boolean failed,
                              @Nullable String errorMessage) {
        onSqlExecuted(commandType, statementId, sql, elapsedNanos, batchSize, failed, errorMessage, null);
    }

    @Override
    public void onSqlExecuted(SqlCommandType commandType,
                              @Nullable String statementId,
                              @Nullable String sql,
                              long elapsedNanos,
                              int batchSize,
                              boolean failed,
                              @Nullable String errorMessage,
                              @Nullable List<String> params) {
        SqlCommandType resolvedType = (commandType != null ? commandType : SqlCommandType.OTHER);
        tally.addSql(resolvedType, elapsedNanos, failed,
                elapsedNanos >= 0 && elapsedNanos >= slowSqlNanos);

        List<String> captured = (captureParams && params != null && !params.isEmpty() ? params : null);
        String key = resolveGroupKey(resolvedType, statementId, sql);
        if (key == null) {
            others.add(elapsedNanos, batchSize, failed, errorMessage, null, 0);
            return;
        }
        StatementGroup group = groups.get(key);
        if (group == null) {
            if (groups.size() >= config.getMaxStatementGroups()) {
                others.add(elapsedNanos, batchSize, failed, errorMessage, null, 0);
                return;
            }
            group = new StatementGroup(statementId, sql, resolvedType);
            groups.put(key, group);
        }
        group.add(elapsedNanos, batchSize, failed, errorMessage, captured, config.getMaxParamSamplesPerGroup());
    }

    @Nullable
    private static String resolveGroupKey(SqlCommandType type, @Nullable String statementId, @Nullable String sql) {
        if (statementId != null) {
            return "id:" + statementId + "\0" + type.name();
        }
        if (sql != null) {
            return "sql:" + sql;
        }
        return null;
    }

    /**
     * Summarizes all collected SQL executions and determines anomaly reasons.
     * @param activityElapsedMillis total elapsed time of the enclosing activity in milliseconds
     * @return the computed {@link SqlSummary}
     */
    @NonNull
    SqlSummary summarize(long activityElapsedMillis) {
        boolean hasRepeatedSelect = false;
        int repeatThreshold = config.getRepeatThreshold();
        for (StatementGroup group : groups.values()) {
            if (group.commandType == SqlCommandType.SELECT && group.count >= repeatThreshold) {
                hasRepeatedSelect = true;
                break;
            }
        }

        long timeMs = TimeUnit.NANOSECONDS.toMillis(tally.totalNanos);
        long maxMs = TimeUnit.NANOSECONDS.toMillis(tally.maxNanos);
        long poolWaitMs = TimeUnit.NANOSECONDS.toMillis(tally.totalAcquireNanos);

        List<String> reasons = new ArrayList<>(6);
        if (activityElapsedMillis >= config.getSlowActivityMillis() &&
                (tally.count > 0 || poolWaitMs > 0)) {
            reasons.add("slow-activity");
        }
        if (tally.slow > 0) {
            reasons.add("slow-sql");
        }
        if (poolWaitMs >= config.getPoolWaitWarnMillis()) {
            reasons.add("pool-wait");
        }
        if (hasRepeatedSelect) {
            reasons.add("n-plus-one");
        }
        if (tally.count >= config.getSqlCountThreshold()) {
            reasons.add("excessive-sql");
        }
        if (tally.failed > 0 || tally.connectionFailures > 0) {
            reasons.add("sql-error");
        }

        return new SqlSummary(
                tally.count,
                tally.select,
                tally.insert,
                tally.update,
                tally.delete,
                tally.other,
                tally.failed,
                tally.slow,
                tally.timedCount > 0,
                timeMs,
                maxMs,
                tally.connectionAcquires,
                tally.connectionFailures,
                tally.connectionError,
                poolWaitMs,
                reasons
        );
    }

    /**
     * Appends the compact {@code sql} summary object to the given {@link JsonBuilder}
     * if any SQL or connection acquisition occurred during the activity.
     * @param jb the active {@link JsonBuilder} inside the activity object
     * @param summary the computed summary
     */
    void writeActivitySummary(@NonNull JsonBuilder jb, @NonNull SqlSummary summary) {
        if (!summary.hasActivity()) {
            return;
        }
        long writeCount = summary.insert + summary.update + summary.delete + summary.other;
        jb.object("sql")
                .put("count", summary.count)
                .put("select", summary.select)
                .put("write", writeCount)
                .put("timeMs", summary.timed ? summary.timeMs : null)
                .put("poolWaitMs", summary.poolWaitMs > 0 ? summary.poolWaitMs : null)
                .put("slow", summary.slow)
                .put("failed", summary.failed)
                .put("flags", summary.reasons.isEmpty() ? null : summary.reasons)
            .endObject();
    }

    /**
     * Builds the serialized {@code event/trace} JSON payload for an abnormal activity,
     * lazily normalizing SQL statements and enforcing the configured byte cap.
     */
    @NonNull
    String buildTraceJson(@NonNull String traceId,
                          @NonNull TraceContext ctx,
                          @NonNull SqlSummary summary,
                          long droppedCount) {
        return buildTraceJson(traceId, ctx, summary, droppedCount, false);
    }

    /**
     * Builds the serialized {@code event/trace} JSON payload for a profiled activity,
     * lazily normalizing SQL statements and enforcing the configured byte cap.
     */
    @NonNull
    String buildTraceJson(@NonNull String traceId,
                          @NonNull TraceContext ctx,
                          @NonNull SqlSummary summary,
                          long droppedCount,
                          boolean captureAll) {
        List<String> effectiveReasons = (!summary.reasons.isEmpty()
                ? summary.reasons
                : (captureAll ? List.of("capture-all") : summary.reasons));
        List<StatementGroup> merged = normalizeAndMergeGroups();
        merged.sort(Comparator
                .comparingLong((StatementGroup g) -> g.totalNanos).reversed()
                .thenComparingInt((StatementGroup g) -> g.count).reversed());

        int maxBytes = config.getMaxTraceBytes();
        String json = serializeTrace(traceId, ctx, summary, effectiveReasons, merged,
                others.count, others.totalNanos, droppedCount);
        while (json.getBytes(StandardCharsets.UTF_8).length > maxBytes && !merged.isEmpty()) {
            int cutIndex = Math.max(1, merged.size() / 2);
            int extraCount = others.count;
            long extraNanos = others.totalNanos;
            List<StatementGroup> trimmed = new ArrayList<>(cutIndex);
            for (int i = 0; i < merged.size(); i++) {
                StatementGroup g = merged.get(i);
                if (i < cutIndex) {
                    trimmed.add(g);
                } else {
                    extraCount += g.count;
                    extraNanos += g.totalNanos;
                }
            }
            if (trimmed.size() == merged.size()) {
                trimmed.removeLast();
                extraCount += merged.getLast().count;
                extraNanos += merged.getLast().totalNanos;
            }
            merged = trimmed;
            json = serializeTrace(traceId, ctx, summary, effectiveReasons, merged,
                    extraCount, extraNanos, droppedCount);
            if (merged.isEmpty()) {
                break;
            }
        }
        return json;
    }

    @NonNull
    private List<StatementGroup> normalizeAndMergeGroups() {
        Map<String, StatementGroup> mergedMap = new LinkedHashMap<>(groups.size());
        int maxLen = config.getMaxSqlLength();
        boolean stripComments = config.isStripComments();
        int maxSamples = config.getMaxParamSamplesPerGroup();
        for (StatementGroup g : groups.values()) {
            boolean maskLiterals = !(captureParams && g.paramSamples != null && !g.paramSamples.isEmpty());
            String normalizedSql = SqlTextNormalizer.normalize(g.sql, maxLen, stripComments, maskLiterals);
            String mergeKey = (g.statementId != null ? g.statementId : "") + "\0" +
                    g.commandType.name() + "\0" + (normalizedSql != null ? normalizedSql : "");
            StatementGroup existing = mergedMap.get(mergeKey);
            if (existing == null) {
                StatementGroup copy = new StatementGroup(g.statementId, normalizedSql, g.commandType);
                copy.mergeFrom(g, maxSamples);
                mergedMap.put(mergeKey, copy);
            } else {
                existing.mergeFrom(g, maxSamples);
            }
        }
        return new ArrayList<>(mergedMap.values());
    }

    @NonNull
    private String serializeTrace(@NonNull String traceId,
                                  @NonNull TraceContext ctx,
                                  @NonNull SqlSummary summary,
                                  @NonNull List<String> reasons,
                                  @NonNull List<StatementGroup> statements,
                                  int othersCount,
                                  long othersNanos,
                                  long droppedCount) {
        JsonBuilder jb = new JsonBuilder()
                .prettyPrint(false)
                .nullWritable(false)
                .object()
                    .put("id", traceId)
                    .put("timestamp", ctx.startTime)
                    .object("request")
                        .put("method", ctx.requestMethod)
                        .put("name", ctx.requestName)
                        .put("translet", ctx.transletName)
                    .endObject()
                    .put("elapsedTime", ctx.elapsedTime)
                    .put("error", ctx.error)
                    .put("thread", ctx.threadName)
                    .put("sessionId", ctx.sessionId)
                    .put("username", ctx.username)
                    .put("reasons", reasons)
                    .object("sql")
                        .put("count", summary.count)
                        .put("select", summary.select)
                        .put("insert", summary.insert)
                        .put("update", summary.update)
                        .put("delete", summary.delete)
                        .put("other", summary.other)
                        .put("timeMs", summary.timed ? summary.timeMs : null)
                        .put("maxMs", summary.timed ? summary.maxMs : null)
                        .put("poolWaitMs", summary.poolWaitMs)
                        .put("slow", summary.slow)
                        .put("failed", summary.failed)
                        .put("connectionError", summary.connectionError)
                    .endObject()
                    .array("statements");

        for (StatementGroup g : statements) {
            jb.object()
                    .put("statementId", g.statementId)
                    .put("sql", g.sql)
                    .put("type", g.commandType.name().toLowerCase(Locale.ROOT))
                    .put("count", g.count)
                    .put("batchSize", g.totalBatchSize > g.count ? g.totalBatchSize : null)
                    .put("totalMs", g.timedCount > 0 ? TimeUnit.NANOSECONDS.toMillis(g.totalNanos) : null)
                    .put("maxMs", g.timedCount > 0 ? TimeUnit.NANOSECONDS.toMillis(g.maxNanos) : null)
                    .put("failed", g.failed)
                    .put("error", g.error);
            if (g.paramSamples != null && !g.paramSamples.isEmpty()) {
                jb.array("params");
                for (List<String> paramSet : g.paramSamples) {
                    jb.array();
                    for (String val : paramSet) {
                        jb.put(val != null ? val : "NULL");
                    }
                    jb.endArray();
                }
                jb.endArray();
            }
            jb.endObject();
        }
        jb.endArray();

        if (othersCount > 0) {
            jb.object("others")
                    .put("count", othersCount)
                    .put("totalMs", TimeUnit.NANOSECONDS.toMillis(othersNanos))
                .endObject();
        }
        jb.put("dropped", droppedCount);
        jb.endObject();
        return jb.toString();
    }

    private static final class Tally {

        long count;
        long select;
        long insert;
        long update;
        long delete;
        long other;
        long failed;
        long slow;
        long timedCount;
        long totalNanos;
        long maxNanos;
        long connectionAcquires;
        long connectionFailures;
        @Nullable
        String connectionError;
        long totalAcquireNanos;
        long maxAcquireNanos;

        void addConnectionAcquire(long acquireNanos, boolean failed, @Nullable String errorMessage) {
            connectionAcquires++;
            if (failed) {
                connectionFailures++;
                if (connectionError == null && errorMessage != null && !errorMessage.isEmpty()) {
                    connectionError = errorMessage;
                }
            }
            if (acquireNanos > 0) {
                totalAcquireNanos += acquireNanos;
                if (acquireNanos > maxAcquireNanos) {
                    maxAcquireNanos = acquireNanos;
                }
            }
        }

        void addSql(@NonNull SqlCommandType type, long elapsedNanos, boolean failed, boolean slow) {
            count++;
            switch (type) {
                case SELECT -> select++;
                case INSERT -> insert++;
                case UPDATE -> update++;
                case DELETE -> delete++;
                default -> other++;
            }
            if (failed) {
                this.failed++;
            }
            if (slow) {
                this.slow++;
            }
            if (elapsedNanos >= 0) {
                timedCount++;
                totalNanos += elapsedNanos;
                if (elapsedNanos > maxNanos) {
                    maxNanos = elapsedNanos;
                }
            }
        }

    }

    private static final class StatementGroup {

        @Nullable
        final String statementId;
        @Nullable
        final String sql;
        final SqlCommandType commandType;
        int count;
        long totalBatchSize;
        int timedCount;
        long totalNanos;
        long maxNanos;
        int failed;
        @Nullable
        String error;
        @Nullable
        List<List<String>> paramSamples;

        StatementGroup(@Nullable String statementId, @Nullable String sql, @NonNull SqlCommandType commandType) {
            this.statementId = statementId;
            this.sql = sql;
            this.commandType = commandType;
        }

        void add(long elapsedNanos,
                 int batchSize,
                 boolean failed,
                 @Nullable String errorMessage,
                 @Nullable List<String> params,
                 int maxParamSamples) {
            this.count++;
            this.totalBatchSize += Math.max(1, batchSize);
            if (elapsedNanos >= 0) {
                this.timedCount++;
                this.totalNanos += elapsedNanos;
                if (elapsedNanos > this.maxNanos) {
                    this.maxNanos = elapsedNanos;
                }
            }
            if (failed) {
                this.failed++;
                if (this.error == null && errorMessage != null && !errorMessage.isEmpty()) {
                    this.error = errorMessage;
                }
            }
            if (params != null && maxParamSamples > 0) {
                if (this.paramSamples == null) {
                    this.paramSamples = new ArrayList<>(Math.min(4, maxParamSamples));
                }
                if (this.paramSamples.size() < maxParamSamples) {
                    this.paramSamples.add(params);
                }
            }
        }

        void mergeFrom(@NonNull StatementGroup other, int maxParamSamples) {
            this.count += other.count;
            this.totalBatchSize += other.totalBatchSize;
            this.timedCount += other.timedCount;
            this.totalNanos += other.totalNanos;
            if (other.maxNanos > this.maxNanos) {
                this.maxNanos = other.maxNanos;
            }
            this.failed += other.failed;
            if (this.error == null && other.error != null) {
                this.error = other.error;
            }
            if (other.paramSamples != null && !other.paramSamples.isEmpty() && maxParamSamples > 0) {
                if (this.paramSamples == null) {
                    this.paramSamples = new ArrayList<>(Math.min(other.paramSamples.size(), maxParamSamples));
                }
                for (List<String> sample : other.paramSamples) {
                    if (this.paramSamples.size() >= maxParamSamples) {
                        break;
                    }
                    this.paramSamples.add(sample);
                }
            }
        }

    }

    record SqlSummary(
            long count,
            long select,
            long insert,
            long update,
            long delete,
            long other,
            long failed,
            long slow,
            boolean timed,
            long timeMs,
            long maxMs,
            long connectionAcquires,
            long connectionFailures,
            @Nullable String connectionError,
            long poolWaitMs,
            List<String> reasons) {

        boolean hasActivity() {
            return (count > 0 || connectionAcquires > 0);
        }

        boolean isAbnormal() {
            return !reasons.isEmpty();
        }

    }

    record TraceContext(
            long startTime,
            long elapsedTime,
            boolean error,
            String threadName,
            @Nullable String sessionId,
            @Nullable String username,
            @Nullable String requestMethod,
            @Nullable String requestName,
            @Nullable String transletName) {

        TraceContext(
                long startTime,
                long elapsedTime,
                boolean error,
                String threadName,
                @Nullable String sessionId,
                @Nullable String requestMethod,
                @Nullable String requestName,
                @Nullable String transletName) {
            this(startTime, elapsedTime, error, threadName, sessionId, null,
                    requestMethod, requestName, transletName);
        }

    }

}
