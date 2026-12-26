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
package com.aspectran.aspectow.appmon.engine.config;

import com.aspectran.utils.apon.DefaultParameters;
import com.aspectran.utils.apon.ParameterKey;
import com.aspectran.utils.apon.ValueType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Configuration for request-scoped SQL profiling on an activity event.
 */
public class SqlProfilingConfig extends DefaultParameters {

    private static final Logger logger = LoggerFactory.getLogger(SqlProfilingConfig.class);

    public static final long DEFAULT_SLOW_ACTIVITY_MILLIS = 1000L;
    public static final long DEFAULT_SLOW_SQL_MILLIS = 200L;
    public static final long DEFAULT_POOL_WAIT_WARN_MILLIS = 100L;
    public static final int DEFAULT_SQL_COUNT_THRESHOLD = 50;
    public static final int DEFAULT_REPEAT_THRESHOLD = 10;
    public static final int DEFAULT_MAX_SQL_LENGTH = 1000;
    public static final int DEFAULT_MAX_STATEMENT_GROUPS = 50;
    public static final int DEFAULT_MAX_TRACE_BYTES = 65536;
    public static final int DEFAULT_TRACE_BUFFER_SIZE = 100;
    public static final int DEFAULT_MAX_TRACES_PER_SECOND = 5;
    public static final int DEFAULT_REPLAY_TRACES = 20;
    public static final int DEFAULT_CAPTURE_DURATION_SECONDS = 120;
    public static final int DEFAULT_MAX_PARAM_LENGTH = 128;
    public static final int DEFAULT_MAX_PARAMS_PER_STATEMENT = 32;
    public static final int DEFAULT_MAX_PARAM_SAMPLES_PER_GROUP = 5;
    public static final int DEFAULT_CAPTURE_ALL_MAX_TRACES_PER_SECOND = 20;

    private static final ParameterKey slowActivityMillis;
    private static final ParameterKey slowSqlMillis;
    private static final ParameterKey poolWaitWarnMillis;
    private static final ParameterKey sqlCountThreshold;
    private static final ParameterKey repeatThreshold;
    private static final ParameterKey maxSqlLength;
    private static final ParameterKey maxStatementGroups;
    private static final ParameterKey maxTraceBytes;
    private static final ParameterKey traceBufferSize;
    private static final ParameterKey maxTracesPerSecond;
    private static final ParameterKey replayTraces;
    private static final ParameterKey captureDurationSeconds;
    private static final ParameterKey maxParamLength;
    private static final ParameterKey maxParamsPerStatement;
    private static final ParameterKey maxParamSamplesPerGroup;
    private static final ParameterKey captureAllMaxTracesPerSecond;
    private static final ParameterKey stripComments;
    private static final ParameterKey enabled;

    private static final ParameterKey[] parameterKeys;

    static {
        slowActivityMillis = new ParameterKey("slowActivityMillis", ValueType.LONG);
        slowSqlMillis = new ParameterKey("slowSqlMillis", ValueType.LONG);
        poolWaitWarnMillis = new ParameterKey("poolWaitWarnMillis", ValueType.LONG);
        sqlCountThreshold = new ParameterKey("sqlCountThreshold", ValueType.INT);
        repeatThreshold = new ParameterKey("repeatThreshold", ValueType.INT);
        maxSqlLength = new ParameterKey("maxSqlLength", ValueType.INT);
        maxStatementGroups = new ParameterKey("maxStatementGroups", ValueType.INT);
        maxTraceBytes = new ParameterKey("maxTraceBytes", ValueType.INT);
        traceBufferSize = new ParameterKey("traceBufferSize", ValueType.INT);
        maxTracesPerSecond = new ParameterKey("maxTracesPerSecond", ValueType.INT);
        replayTraces = new ParameterKey("replayTraces", ValueType.INT);
        captureDurationSeconds = new ParameterKey("captureDurationSeconds", ValueType.INT);
        maxParamLength = new ParameterKey("maxParamLength", ValueType.INT);
        maxParamsPerStatement = new ParameterKey("maxParamsPerStatement", ValueType.INT);
        maxParamSamplesPerGroup = new ParameterKey("maxParamSamplesPerGroup", ValueType.INT);
        captureAllMaxTracesPerSecond = new ParameterKey("captureAllMaxTracesPerSecond", ValueType.INT);
        stripComments = new ParameterKey("stripComments", ValueType.BOOLEAN);
        enabled = new ParameterKey("enabled", ValueType.BOOLEAN);

        parameterKeys = new ParameterKey[] {
                slowActivityMillis,
                slowSqlMillis,
                poolWaitWarnMillis,
                sqlCountThreshold,
                repeatThreshold,
                maxSqlLength,
                maxStatementGroups,
                maxTraceBytes,
                traceBufferSize,
                maxTracesPerSecond,
                replayTraces,
                captureDurationSeconds,
                maxParamLength,
                maxParamsPerStatement,
                maxParamSamplesPerGroup,
                captureAllMaxTracesPerSecond,
                stripComments,
                enabled
        };
    }

    /**
     * Instantiates a new {@code SqlProfilingConfig}.
     */
    public SqlProfilingConfig() {
        super(parameterKeys);
    }

    public long getSlowActivityMillis() {
        return getLong(slowActivityMillis, DEFAULT_SLOW_ACTIVITY_MILLIS);
    }

    public void setSlowActivityMillis(long slowActivityMillis) {
        putValue(SqlProfilingConfig.slowActivityMillis, slowActivityMillis);
    }

    public long getSlowSqlMillis() {
        return getLong(slowSqlMillis, DEFAULT_SLOW_SQL_MILLIS);
    }

    public void setSlowSqlMillis(long slowSqlMillis) {
        putValue(SqlProfilingConfig.slowSqlMillis, slowSqlMillis);
    }

    public long getPoolWaitWarnMillis() {
        return getLong(poolWaitWarnMillis, DEFAULT_POOL_WAIT_WARN_MILLIS);
    }

    public void setPoolWaitWarnMillis(long poolWaitWarnMillis) {
        putValue(SqlProfilingConfig.poolWaitWarnMillis, poolWaitWarnMillis);
    }

    public int getSqlCountThreshold() {
        return getInt(sqlCountThreshold, DEFAULT_SQL_COUNT_THRESHOLD);
    }

    public void setSqlCountThreshold(int sqlCountThreshold) {
        putValue(SqlProfilingConfig.sqlCountThreshold, sqlCountThreshold);
    }

    public int getRepeatThreshold() {
        return getInt(repeatThreshold, DEFAULT_REPEAT_THRESHOLD);
    }

    public void setRepeatThreshold(int repeatThreshold) {
        putValue(SqlProfilingConfig.repeatThreshold, repeatThreshold);
    }

    public int getMaxSqlLength() {
        return getInt(maxSqlLength, DEFAULT_MAX_SQL_LENGTH);
    }

    public void setMaxSqlLength(int maxSqlLength) {
        putValue(SqlProfilingConfig.maxSqlLength, maxSqlLength);
    }

    public int getMaxStatementGroups() {
        return getInt(maxStatementGroups, DEFAULT_MAX_STATEMENT_GROUPS);
    }

    public void setMaxStatementGroups(int maxStatementGroups) {
        putValue(SqlProfilingConfig.maxStatementGroups, maxStatementGroups);
    }

    public int getMaxTraceBytes() {
        return getInt(maxTraceBytes, DEFAULT_MAX_TRACE_BYTES);
    }

    public void setMaxTraceBytes(int maxTraceBytes) {
        putValue(SqlProfilingConfig.maxTraceBytes, maxTraceBytes);
    }

    public int getTraceBufferSize() {
        return getInt(traceBufferSize, DEFAULT_TRACE_BUFFER_SIZE);
    }

    public void setTraceBufferSize(int traceBufferSize) {
        putValue(SqlProfilingConfig.traceBufferSize, traceBufferSize);
    }

    public int getMaxTracesPerSecond() {
        return getInt(maxTracesPerSecond, DEFAULT_MAX_TRACES_PER_SECOND);
    }

    public void setMaxTracesPerSecond(int maxTracesPerSecond) {
        putValue(SqlProfilingConfig.maxTracesPerSecond, maxTracesPerSecond);
    }

    public int getReplayTraces() {
        return getInt(replayTraces, DEFAULT_REPLAY_TRACES);
    }

    public void setReplayTraces(int replayTraces) {
        putValue(SqlProfilingConfig.replayTraces, replayTraces);
    }

    public int getCaptureDurationSeconds() {
        return getInt(captureDurationSeconds, DEFAULT_CAPTURE_DURATION_SECONDS);
    }

    public void setCaptureDurationSeconds(int captureDurationSeconds) {
        putValue(SqlProfilingConfig.captureDurationSeconds, captureDurationSeconds);
    }

    public int getMaxParamLength() {
        return getInt(maxParamLength, DEFAULT_MAX_PARAM_LENGTH);
    }

    public void setMaxParamLength(int maxParamLength) {
        putValue(SqlProfilingConfig.maxParamLength, maxParamLength);
    }

    public int getMaxParamsPerStatement() {
        return getInt(maxParamsPerStatement, DEFAULT_MAX_PARAMS_PER_STATEMENT);
    }

    public void setMaxParamsPerStatement(int maxParamsPerStatement) {
        putValue(SqlProfilingConfig.maxParamsPerStatement, maxParamsPerStatement);
    }

    public int getMaxParamSamplesPerGroup() {
        return getInt(maxParamSamplesPerGroup, DEFAULT_MAX_PARAM_SAMPLES_PER_GROUP);
    }

    public void setMaxParamSamplesPerGroup(int maxParamSamplesPerGroup) {
        putValue(SqlProfilingConfig.maxParamSamplesPerGroup, maxParamSamplesPerGroup);
    }

    public int getCaptureAllMaxTracesPerSecond() {
        return getInt(captureAllMaxTracesPerSecond, DEFAULT_CAPTURE_ALL_MAX_TRACES_PER_SECOND);
    }

    public void setCaptureAllMaxTracesPerSecond(int captureAllMaxTracesPerSecond) {
        putValue(SqlProfilingConfig.captureAllMaxTracesPerSecond, captureAllMaxTracesPerSecond);
    }

    public boolean isStripComments() {
        return getBoolean(stripComments, true);
    }

    public void setStripComments(boolean stripComments) {
        putValue(SqlProfilingConfig.stripComments, stripComments);
    }

    public boolean isEnabled() {
        return getBoolean(enabled, false);
    }

    public void setEnabled(boolean enabled) {
        putValue(SqlProfilingConfig.enabled, enabled);
    }

    /**
     * Validates all numeric thresholds and buffer limits, clamping out-of-range
     * values to safe bounds and logging warnings when adjustments are made.
     */
    public void validateAndNormalize() {
        if (getSlowActivityMillis() < 0) {
            logger.warn("Invalid slowActivityMillis ({}); resetting to {}", getSlowActivityMillis(), DEFAULT_SLOW_ACTIVITY_MILLIS);
            setSlowActivityMillis(DEFAULT_SLOW_ACTIVITY_MILLIS);
        }
        if (getSlowSqlMillis() < 0) {
            logger.warn("Invalid slowSqlMillis ({}); resetting to {}", getSlowSqlMillis(), DEFAULT_SLOW_SQL_MILLIS);
            setSlowSqlMillis(DEFAULT_SLOW_SQL_MILLIS);
        }
        if (getPoolWaitWarnMillis() < 0) {
            logger.warn("Invalid poolWaitWarnMillis ({}); resetting to {}", getPoolWaitWarnMillis(), DEFAULT_POOL_WAIT_WARN_MILLIS);
            setPoolWaitWarnMillis(DEFAULT_POOL_WAIT_WARN_MILLIS);
        }
        if (getSqlCountThreshold() < 1) {
            logger.warn("Invalid sqlCountThreshold ({}); resetting to {}", getSqlCountThreshold(), DEFAULT_SQL_COUNT_THRESHOLD);
            setSqlCountThreshold(DEFAULT_SQL_COUNT_THRESHOLD);
        }
        if (getRepeatThreshold() < 2) {
            logger.warn("Invalid repeatThreshold ({}); resetting to {}", getRepeatThreshold(), DEFAULT_REPEAT_THRESHOLD);
            setRepeatThreshold(DEFAULT_REPEAT_THRESHOLD);
        }
        int sqlLen = getMaxSqlLength();
        if (sqlLen < 64 || sqlLen > 10000) {
            int clamped = Math.max(64, Math.min(sqlLen, 10000));
            logger.warn("Out-of-range maxSqlLength ({}); clamping to {}", sqlLen, clamped);
            setMaxSqlLength(clamped);
        }
        int groups = getMaxStatementGroups();
        if (groups < 1 || groups > 500) {
            int clamped = Math.max(1, Math.min(groups, 500));
            logger.warn("Out-of-range maxStatementGroups ({}); clamping to {}", groups, clamped);
            setMaxStatementGroups(clamped);
        }
        int bytes = getMaxTraceBytes();
        if (bytes < 4096 || bytes > 1048576) {
            int clamped = Math.max(4096, Math.min(bytes, 1048576));
            logger.warn("Out-of-range maxTraceBytes ({}); clamping to {}", bytes, clamped);
            setMaxTraceBytes(clamped);
        }
        int bufSize = getTraceBufferSize();
        if (bufSize < 1 || bufSize > 1000) {
            int clamped = Math.max(1, Math.min(bufSize, 1000));
            logger.warn("Out-of-range traceBufferSize ({}); clamping to {}", bufSize, clamped);
            setTraceBufferSize(clamped);
        }
        int rate = getMaxTracesPerSecond();
        if (rate < 1) {
            logger.warn("Invalid maxTracesPerSecond ({}); resetting to {}", rate, DEFAULT_MAX_TRACES_PER_SECOND);
            setMaxTracesPerSecond(DEFAULT_MAX_TRACES_PER_SECOND);
        }
        int replay = getReplayTraces();
        if (replay < 0 || replay > getTraceBufferSize()) {
            int clamped = Math.max(0, Math.min(replay, getTraceBufferSize()));
            logger.warn("Out-of-range replayTraces ({}); clamping to {}", replay, clamped);
            setReplayTraces(clamped);
        }
        int captureDuration = getCaptureDurationSeconds();
        if (captureDuration < 10 || captureDuration > 600) {
            int clamped = Math.max(10, Math.min(captureDuration, 600));
            logger.warn("Out-of-range captureDurationSeconds ({}); clamping to {}", captureDuration, clamped);
            setCaptureDurationSeconds(clamped);
        }
        int paramLen = getMaxParamLength();
        if (paramLen < 16 || paramLen > 2048) {
            int clamped = Math.max(16, Math.min(paramLen, 2048));
            logger.warn("Out-of-range maxParamLength ({}); clamping to {}", paramLen, clamped);
            setMaxParamLength(clamped);
        }
        int maxParams = getMaxParamsPerStatement();
        if (maxParams < 1 || maxParams > 200) {
            int clamped = Math.max(1, Math.min(maxParams, 200));
            logger.warn("Out-of-range maxParamsPerStatement ({}); clamping to {}", maxParams, clamped);
            setMaxParamsPerStatement(clamped);
        }
        int paramSamples = getMaxParamSamplesPerGroup();
        if (paramSamples < 1 || paramSamples > 20) {
            int clamped = Math.max(1, Math.min(paramSamples, 20));
            logger.warn("Out-of-range maxParamSamplesPerGroup ({}); clamping to {}", paramSamples, clamped);
            setMaxParamSamplesPerGroup(clamped);
        }
        int captureAllRate = getCaptureAllMaxTracesPerSecond();
        if (captureAllRate < 1 || captureAllRate > 200) {
            int clamped = Math.max(1, Math.min(captureAllRate, 200));
            logger.warn("Out-of-range captureAllMaxTracesPerSecond ({}); clamping to {}", captureAllRate, clamped);
            setCaptureAllMaxTracesPerSecond(clamped);
        }
    }

}
