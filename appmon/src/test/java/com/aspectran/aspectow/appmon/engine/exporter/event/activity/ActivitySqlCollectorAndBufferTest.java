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
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for {@link ActivitySqlCollector} and {@link SqlTraceBuffer}.
 */
class ActivitySqlCollectorAndBufferTest {

    @Test
    void testAnomalyDetectionGroupingAndPostNormalizationMerge() {
        SqlProfilingConfig config = new SqlProfilingConfig();
        config.setSlowActivityMillis(500L);
        config.setSlowSqlMillis(100L);
        config.setPoolWaitWarnMillis(50L);
        config.setRepeatThreshold(3);
        config.setSqlCountThreshold(10);
        config.setMaxStatementGroups(3);

        ActivitySqlCollector collector = new ActivitySqlCollector(config);
        collector.onConnectionAcquired(TimeUnit.MILLISECONDS.toNanos(60), false);
        // 3 SELECTs with same SQL -> triggers n-plus-one
        for (int i = 0; i < 3; i++) {
            collector.onSqlExecuted(SqlCommandType.SELECT, "VisitMapper.findByPet",
                    "select * from visits where pet_id = ?", TimeUnit.MILLISECONDS.toNanos(10), 1, false);
        }
        // Slow SQL + error + merges after normalization (1 vs 2)
        collector.onSqlExecuted(SqlCommandType.SELECT, null,
                "select * from owners where id = 1", TimeUnit.MILLISECONDS.toNanos(150), 1, false);
        collector.onSqlExecuted(SqlCommandType.SELECT, null,
                "select * from owners where id = 2", TimeUnit.MILLISECONDS.toNanos(5), 1, true,
                "SQLIntegrityConstraintViolationException: Duplicate entry 'vwrv'");
        // Group cap is 3: next distinct key goes to others
        collector.onSqlExecuted(SqlCommandType.UPDATE, "OwnerMapper.touch",
                "update owners set name = ?", TimeUnit.MILLISECONDS.toNanos(2), 1, false);

        ActivitySqlCollector.SqlSummary summary = collector.summarize(600L);
        assertTrue(summary.hasActivity());
        assertTrue(summary.isAbnormal());
        assertEquals(6L, summary.count());
        assertEquals(1L, summary.slow());
        assertEquals(1L, summary.failed());
        assertTrue(summary.poolWaitMs() >= 60L);
        assertEquals(List.of("slow-activity", "slow-sql", "pool-wait", "n-plus-one", "sql-error"), summary.reasons());

        ActivitySqlCollector.TraceContext ctx = new ActivitySqlCollector.TraceContext(
                1700000000000L, 600L, false, "worker-1", "sid-1", "GET", "/owners", "/owners");
        String traceJson = collector.buildTraceJson("petclinic-1", ctx, summary, 0L);

        assertTrue(traceJson.contains("\"id\":\"petclinic-1\""));
        assertTrue(traceJson.contains("\"VisitMapper.findByPet\""));
        assertTrue(traceJson.contains("select * from owners where id = ?"));
        assertTrue(traceJson.contains("\"error\":\"SQLIntegrityConstraintViolationException: Duplicate entry 'vwrv'\""));
        assertTrue(traceJson.contains("\"others\":{\"count\":1"));
    }

    @Test
    void testConnectionErrorRecordedInTraceJson() {
        SqlProfilingConfig config = new SqlProfilingConfig();
        ActivitySqlCollector collector = new ActivitySqlCollector(config);
        collector.onConnectionAcquired(TimeUnit.MILLISECONDS.toNanos(120), true,
                "SQLTransientConnectionException: Connection is not available");

        ActivitySqlCollector.SqlSummary summary = collector.summarize(125L);
        assertTrue(summary.isAbnormal());
        assertEquals(List.of("pool-wait", "sql-error"), summary.reasons());

        ActivitySqlCollector.TraceContext ctx = new ActivitySqlCollector.TraceContext(
                1700000000000L, 125L, true, "worker-1", null, "GET", "/test", "/test");
        String traceJson = collector.buildTraceJson("app-1", ctx, summary, 0L);
        assertTrue(traceJson.contains("\"connectionError\":\"SQLTransientConnectionException: Connection is not available\""));
    }

    @Test
    void testSqlTraceBufferRingAndRateLimiting() {
        SqlTraceBuffer buffer = new SqlTraceBuffer(3, 2);

        long t = 1700000000100L;
        assertTrue(buffer.tryAcquireSlot(t));
        assertTrue(buffer.tryAcquireSlot(t + 10));
        assertFalse(buffer.tryAcquireSlot(t + 20));
        assertEquals(1L, buffer.getDroppedCount());

        // Next second resets rate window
        assertTrue(buffer.tryAcquireSlot(t + 1000));

        buffer.add("{\"id\":\"1\"}");
        buffer.add("{\"id\":\"2\"}");
        buffer.add("{\"id\":\"3\"}");
        buffer.add("{\"id\":\"4\"}");

        assertEquals(List.of("{\"id\":\"3\"}", "{\"id\":\"4\"}"), buffer.recent(2));
        assertEquals(List.of("{\"id\":\"2\"}", "{\"id\":\"3\"}", "{\"id\":\"4\"}"), buffer.recent(10));

        buffer.clear();
        assertTrue(buffer.recent(5).isEmpty());
        assertEquals(0L, buffer.getDroppedCount());
    }

    @Test
    void testCaptureAllAndBindParameters() {
        SqlProfilingConfig config = new SqlProfilingConfig();
        config.setSlowActivityMillis(1000L);
        config.setSlowSqlMillis(500L);
        config.setMaxParamSamplesPerGroup(2);

        ActivitySqlCollector collector = new ActivitySqlCollector(config, true);
        collector.onSqlExecuted(SqlCommandType.SELECT, "AccountMapper.get",
                "SELECT * FROM ACCOUNT WHERE STATUS = 'OK' AND USERID = ?",
                TimeUnit.MILLISECONDS.toNanos(3), 1, false, null, List.of("'j2ee'"));
        collector.onSqlExecuted(SqlCommandType.SELECT, "AccountMapper.get",
                "SELECT * FROM ACCOUNT WHERE STATUS = 'OK' AND USERID = ?",
                TimeUnit.MILLISECONDS.toNanos(2), 1, false, null, List.of("'admin'"));

        ActivitySqlCollector.SqlSummary summary = collector.summarize(10L);
        assertTrue(summary.hasActivity());
        assertFalse(summary.isAbnormal());

        ActivitySqlCollector.TraceContext ctx = new ActivitySqlCollector.TraceContext(
                1700000000000L, 10L, false, "worker-1", "sid-1", "GET", "/account", "/account");
        String traceJson = collector.buildTraceJson("jpetstore-1", ctx, summary, 0L, true);

        assertTrue(traceJson.contains("\"reasons\":[\"capture-all\"]"));
        assertTrue(traceJson.contains("STATUS = 'OK' AND USERID = ?"));
        assertTrue(traceJson.contains("\"params\":[[\"'j2ee'\"],[\"'admin'\"]]"));
    }

}
