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

import com.aspectran.aspectow.appmon.common.support.IPCountryResolver;
import com.aspectran.aspectow.appmon.engine.config.EventInfo;
import com.aspectran.aspectow.appmon.engine.config.ProfilingConfig;
import com.aspectran.aspectow.appmon.engine.config.SqlProfilingConfig;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterManager;
import com.aspectran.aspectow.appmon.engine.exporter.event.AbstractEventReader;
import com.aspectran.aspectow.appmon.engine.exporter.event.SessionUserExtractor;
import com.aspectran.aspectow.appmon.engine.persist.counter.EventCount;
import com.aspectran.aspectow.appmon.engine.relay.CommandOptions;
import com.aspectran.core.component.UnavailableException;
import com.aspectran.core.context.ActivityContext;
import com.aspectran.core.context.rule.AdviceRule;
import com.aspectran.core.context.rule.AspectRule;
import com.aspectran.core.context.rule.JoinpointRule;
import com.aspectran.core.context.rule.params.PointcutParameters;
import com.aspectran.core.context.rule.type.JoinpointTargetType;
import com.aspectran.core.service.CoreServiceHolder;
import com.aspectran.utils.json.JsonBuilder;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.List;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Reads Aspectran's activity events by dynamically adding an aspect.
 * This reader injects an advice into the target ActivityContext to capture
 * activity lifecycle events and broadcast them.
 *
 * <p>Created: 2024-12-18</p>
 */
public class ActivityEventReader extends AbstractEventReader {

    private static final Logger logger = LoggerFactory.getLogger(ActivityEventReader.class);

    private String aspectId;

    private IPCountryResolver ipCountryResolver;

    private SessionUserExtractor userExtractor;

    private SqlProfilingConfig sqlProfilingConfig;

    private SqlTraceBuffer sqlTraceBuffer;

    private volatile boolean sqlProfilingEnabled;

    private volatile long captureAllUntilMillis;

    private volatile long captureParamsUntilMillis;

    private final AtomicLong traceSequence = new AtomicLong();

    /**
     * Instantiates a new ActivityEventReader.
     * @param exporterManager the exporter manager
     * @param eventInfo the event configuration
     * @param eventCount the event counter
     */
    public ActivityEventReader(
            @NonNull ExporterManager exporterManager,
            @NonNull EventInfo eventInfo,
            @NonNull EventCount eventCount) {
        super(exporterManager, eventInfo, eventCount);
    }

    @Nullable
    public IPCountryResolver getIpCountryResolver() {
        return ipCountryResolver;
    }

    @Nullable
    public SessionUserExtractor getUserExtractor() {
        return userExtractor;
    }

    @Nullable
    public SqlProfilingConfig getSqlProfilingConfig() {
        return (sqlProfilingEnabled ? sqlProfilingConfig : null);
    }

    /**
     * Returns whether SQL profiling is configured on this event reader.
     * @return {@code true} if {@code profiling.sql} is configured
     */
    public boolean hasSqlProfilingConfig() {
        return (sqlProfilingConfig != null);
    }

    /**
     * Returns whether SQL profiling is currently enabled at runtime.
     * @return {@code true} if configured and enabled
     */
    public boolean isSqlProfilingEnabled() {
        return (sqlProfilingConfig != null && sqlProfilingEnabled);
    }

    /**
     * Enables or disables SQL profiling at runtime when configured.
     * Disabling SQL profiling also clears temporary capture-all and parameter capture modes.
     * @param enabled {@code true} to enable, {@code false} to disable
     * @return {@code true} if SQL profiling is configured and updated
     */
    public boolean setSqlProfilingEnabled(boolean enabled) {
        if (sqlProfilingConfig == null) {
            return false;
        }
        this.sqlProfilingEnabled = enabled;
        if (!enabled) {
            this.captureAllUntilMillis = 0L;
            this.captureParamsUntilMillis = 0L;
            if (sqlTraceBuffer != null) {
                sqlTraceBuffer.clear();
            }
        }
        return true;
    }

    /**
     * Returns whether temporary capture-all SQL tracing is currently active.
     * @return {@code true} if SQL profiling and capture-all are enabled and not expired
     */
    public boolean isCaptureAllSqlEnabled() {
        if (!isSqlProfilingEnabled()) {
            return false;
        }
        long until = this.captureAllUntilMillis;
        if (until <= 0L) {
            return false;
        }
        if (System.currentTimeMillis() >= until) {
            this.captureAllUntilMillis = 0L;
            return false;
        }
        return true;
    }

    /**
     * Enables or disables temporary capture-all SQL tracing for the configured TTL.
     * @param enabled {@code true} to enable, {@code false} to disable
     * @return the expiration epoch time in millis if enabled, or {@code 0L} if disabled/unavailable
     */
    public long setCaptureAllSqlEnabled(boolean enabled) {
        if (!isSqlProfilingEnabled() || sqlProfilingConfig == null) {
            return 0L;
        }
        if (enabled) {
            long until = System.currentTimeMillis() + (sqlProfilingConfig.getCaptureDurationSeconds() * 1000L);
            this.captureAllUntilMillis = until;
            return until;
        } else {
            this.captureAllUntilMillis = 0L;
            return 0L;
        }
    }

    /**
     * Returns whether temporary JDBC bind parameter capture is currently active.
     * @return {@code true} if SQL profiling and parameter capture are enabled and not expired
     */
    public boolean isCaptureSqlParamsEnabled() {
        if (!isSqlProfilingEnabled()) {
            return false;
        }
        long until = this.captureParamsUntilMillis;
        if (until <= 0L) {
            return false;
        }
        if (System.currentTimeMillis() >= until) {
            this.captureParamsUntilMillis = 0L;
            return false;
        }
        return true;
    }

    /**
     * Enables or disables temporary JDBC bind parameter capture for the configured TTL.
     * @param enabled {@code true} to enable, {@code false} to disable
     * @return the expiration epoch time in millis if enabled, or {@code 0L} if disabled/unavailable
     */
    public long setCaptureSqlParamsEnabled(boolean enabled) {
        if (!isSqlProfilingEnabled() || sqlProfilingConfig == null) {
            return 0L;
        }
        if (enabled) {
            long until = System.currentTimeMillis() + (sqlProfilingConfig.getCaptureDurationSeconds() * 1000L);
            this.captureParamsUntilMillis = until;
            return until;
        } else {
            this.captureParamsUntilMillis = 0L;
            return 0L;
        }
    }

    @Override
    public void init() throws Exception {
        aspectId = getClass().getName() + ".ASPECT@" + hashCode() + "[" + getEventInfo().getTarget() + "]";
        if (getExporterManager().containsBean(IPCountryResolver.class)) {
            ipCountryResolver = getExporterManager().getBean(IPCountryResolver.class);
        }
        if (SessionUserExtractor.hasExplicitUserConfig(getEventInfo()) || getExporterManager().getUserExtractor() == null) {
            userExtractor = SessionUserExtractor.create(
                    getExporterManager(), getEventInfo(), getEventInfo().getTarget());
        } else {
            userExtractor = getExporterManager().getUserExtractor();
        }
        ProfilingConfig profilingConfig = getEventInfo().getProfilingConfig();
        if (profilingConfig != null && profilingConfig.hasSqlProfilingConfig()) {
            SqlProfilingConfig sqlConfig = profilingConfig.getSqlProfilingConfig();
            if (sqlConfig != null) {
                sqlConfig.validateAndNormalize();
                this.sqlProfilingConfig = sqlConfig;
                this.sqlTraceBuffer = new SqlTraceBuffer(
                        sqlConfig.getTraceBufferSize(),
                        sqlConfig.getMaxTracesPerSecond());
                this.sqlProfilingEnabled = sqlConfig.isEnabled();
            }
        }
    }

    @Override
    public void start() throws Exception {
        ActivityContext context = CoreServiceHolder.findActivityContext(getEventInfo().getTarget());
        if (context == null) {
            throw new Exception("Could not find ActivityContext named '" + getEventInfo().getTarget() + "'");
        }

        AspectRule aspectRule = new AspectRule();
        aspectRule.setId(aspectId);
        aspectRule.setOrder(Integer.MIN_VALUE);
        aspectRule.setIsolated(true);

        JoinpointRule joinpointRule = new JoinpointRule();
        joinpointRule.setJoinpointTargetType(JoinpointTargetType.ACTIVITY);
        PointcutParameters pointcutParameters = getEventInfo().resolvePointcutParameters();
        if (pointcutParameters != null) {
            JoinpointRule.updatePointcutRule(joinpointRule, pointcutParameters);
        }
        aspectRule.setJoinpointRule(joinpointRule);

        AdviceRule beforeAdviceRule = aspectRule.newBeforeAdviceRule();
        beforeAdviceRule.setAdviceAction("ActivityEventAdvice.before()", activity -> {
            ActivityEventAdvice activityEventAdvice = new ActivityEventAdvice(ActivityEventReader.this);
            activityEventAdvice.before(activity);
            return activityEventAdvice;
        });

        AdviceRule finallyAdviceRule = aspectRule.newFinallyAdviceRule();
        finallyAdviceRule.setAdviceAction("ActivityEventAdvice.after()", activity -> {
            ActivityEventAdvice activityEventAdvice = activity.getBeforeAdviceResult(aspectId);
            if (activityEventAdvice != null) {
                try {
                    String json = activityEventAdvice.after(activity);
                    getEventExporter().broadcast(json);
                } finally {
                    activityEventAdvice.releaseSqlBinding();
                }
            }
            return null;
        });

        context.getAspectRuleRegistry().addAspectRule(aspectRule);
    }

    @Override
    public void stop() {
        try {
            ActivityContext context = CoreServiceHolder.findActivityContext(getEventInfo().getTarget());
            if (context != null) {
                try {
                    context.getAspectRuleRegistry().removeAspectRule(aspectId);
                } catch (UnavailableException e) {
                    // ignored
                }
            }
        } catch (Exception e) {
            logger.warn(e.getMessage(), e);
        }
    }

    @Override
    public void destroy() {
        if (sqlTraceBuffer != null) {
            sqlTraceBuffer.clear();
        }
    }

    void submitSqlTrace(@NonNull ActivitySqlCollector collector,
                        ActivitySqlCollector.@NonNull TraceContext context,
                        ActivitySqlCollector.@NonNull SqlSummary summary) {
        submitSqlTrace(collector, context, summary, false);
    }

    void submitSqlTrace(@NonNull ActivitySqlCollector collector,
                        ActivitySqlCollector.@NonNull TraceContext context,
                        ActivitySqlCollector.@NonNull SqlSummary summary,
                        boolean captureAll) {
        if (sqlTraceBuffer == null || sqlProfilingConfig == null) {
            return;
        }
        int rateLimit = (captureAll
                ? Math.max(sqlProfilingConfig.getMaxTracesPerSecond(),
                        sqlProfilingConfig.getCaptureAllMaxTracesPerSecond())
                : sqlProfilingConfig.getMaxTracesPerSecond());
        if (!sqlTraceBuffer.tryAcquireSlot(context.startTime() + context.elapsedTime(), rateLimit)) {
            return;
        }
        String appId = getEventInfo().getAppId();
        String traceId = (appId != null ? appId : "app") + "-" +
                context.startTime() + "-" + traceSequence.incrementAndGet();
        String traceJson = collector.buildTraceJson(traceId, context, summary,
                sqlTraceBuffer.getDroppedCount(), captureAll);
        sqlTraceBuffer.add(traceJson);
        getEventExporter().broadcast("trace", traceJson);
    }

    @Override
    public String read() {
        long interim = getEventCount().getTallying().getTotal();
        long total = interim + getEventCount().getTallied().getTotal();
        long errors = getEventCount().getTallying().getAux();

        return new JsonBuilder()
            .prettyPrint(false)
            .nullWritable(false)
            .object()
                .object("activities")
                    .put("total", total)
                    .put("interim", interim)
                    .put("errors", errors)
                .endObject()
            .endObject()
            .toString();
    }

    @Override
    public void readExtra(List<String> messages, CommandOptions commandOptions) {
        if (sqlProfilingEnabled && sqlTraceBuffer != null && sqlProfilingConfig != null && messages != null) {
            int limit = sqlProfilingConfig.getReplayTraces();
            if (limit > 0) {
                String prefix = getEventExporter().getPrefix("trace");
                for (String traceJson : sqlTraceBuffer.recent(limit)) {
                    messages.add(prefix + traceJson);
                }
            }
        }
    }

}
