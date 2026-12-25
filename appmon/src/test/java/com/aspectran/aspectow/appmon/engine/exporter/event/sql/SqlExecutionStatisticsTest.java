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

import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlExecutionStatistics.Registry;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlExecutionStatistics.Snapshot;
import org.junit.jupiter.api.Test;

import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;

/**
 * Test case for {@link SqlExecutionStatistics}.
 */
class SqlExecutionStatisticsTest {

    @Test
    void testRecordingAndMaxReset() {
        SqlExecutionStatistics stats = new SqlExecutionStatistics("app1", 100L);
        stats.recordConnectionAcquire(TimeUnit.MILLISECONDS.toNanos(5), false);
        stats.recordConnectionAcquire(TimeUnit.MILLISECONDS.toNanos(2), true);

        stats.recordSql(SqlCommandType.SELECT, TimeUnit.MILLISECONDS.toNanos(50), false);
        stats.recordSql(SqlCommandType.UPDATE, TimeUnit.MILLISECONDS.toNanos(150), true);
        stats.recordSql(SqlCommandType.SELECT, -1L, false);

        Snapshot s1 = stats.snapshotAndResetMax();
        assertEquals(3L, s1.executions());
        assertEquals(1L, s1.failures());
        assertEquals(1L, s1.slowExecutions());
        assertEquals(2L, s1.timedExecutions());
        assertEquals(TimeUnit.MILLISECONDS.toNanos(200), s1.totalElapsedNanos());
        assertEquals(TimeUnit.MILLISECONDS.toNanos(150), s1.maxElapsedNanos());
        assertEquals(2L, s1.connectionAcquires());
        assertEquals(1L, s1.connectionFailures());
        assertEquals(TimeUnit.MILLISECONDS.toNanos(7), s1.totalAcquireNanos());

        Snapshot s2 = stats.snapshotAndResetMax();
        assertEquals(0L, s2.maxElapsedNanos());
    }

    @Test
    void testRegistryLifecycle() {
        SqlExecutionStatistics s1 = Registry.register("testapp.main", 100L);
        SqlExecutionStatistics s2 = Registry.register("testapp.audit", 100L);
        try {
            assertSame(s1, Registry.find("testapp.main"));
            assertEquals(2, Registry.findAll("testapp.").size());

            // Re-registering under the same name replaces stale instance; releasing stale does not remove new
            SqlExecutionStatistics s1New = Registry.register("testapp.main", 100L);
            Registry.release("testapp.main", s1);
            assertNotNull(Registry.find("testapp.main"));
            Registry.release("testapp.main", s1New);
            assertNull(Registry.find("testapp.main"));
        } finally {
            Registry.release("testapp.main", s1);
            Registry.release("testapp.audit", s2);
        }
    }

}
