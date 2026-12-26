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
package com.aspectran.aspectow.appmon.engine.support.jdbc;

import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlCommandType;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlExecutionListener;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlExecutionStatistics;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlTrace;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.Test;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.sql.Types;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for {@link TracingDataSource}.
 */
class TracingDataSourceTest {

    private record Recorded(SqlCommandType type, String statementId, String sql,
                            long nanos, int batchSize, boolean failed, String errorMessage) {
    }

    private JdbcDataSource createH2DataSource(String dbName) {
        JdbcDataSource ds = new JdbcDataSource();
        ds.setURL("jdbc:h2:mem:" + dbName + ";DB_CLOSE_DELAY=-1");
        ds.setUser("sa");
        ds.setPassword("");
        return ds;
    }

    @Test
    void testPreparedStatementBatchFailureAndStatistics() throws Exception {
        JdbcDataSource target = createH2DataSource("tracing_ds_test1");
        TracingDataSource tracingDs = new TracingDataSource(target);
        tracingDs.setStatisticsEnabled(true);
        tracingDs.setStatisticsName("h2.tracing.test");
        tracingDs.setSlowThresholdMillis(0L);
        tracingDs.initialize();

        List<Recorded> events = new ArrayList<>();
        AtomicInteger acquires = new AtomicInteger();

        try (SqlTrace.Binding ignored = SqlTrace.bind(new SqlExecutionListener() {
            @Override
            public void onConnectionAcquired(long acquireNanos, boolean failed) {
                acquires.incrementAndGet();
            }

            @Override
            public void onSqlExecuted(SqlCommandType type, String statementId, String sql,
                                      long nanos, int batchSize, boolean failed) {
                events.add(new Recorded(type, statementId, sql, nanos, batchSize, failed, null));
            }

            @Override
            public void onSqlExecuted(SqlCommandType type, String statementId, String sql,
                                      long nanos, int batchSize, boolean failed, String errorMessage) {
                events.add(new Recorded(type, statementId, sql, nanos, batchSize, failed, errorMessage));
            }
        })) {
            try (Connection conn = tracingDs.getConnection()) {
                try (Statement st = conn.createStatement()) {
                    st.execute("CREATE TABLE IF NOT EXISTS items (id INT PRIMARY KEY, name VARCHAR(50))");
                }
                SqlTrace.enterStatement("ItemMapper.insertBatch");
                try (PreparedStatement ps = conn.prepareStatement("INSERT INTO items (id, name) VALUES (?, ?)")) {
                    ps.setInt(1, 1);
                    ps.setString(2, "dog");
                    ps.addBatch();
                    ps.setInt(1, 2);
                    ps.setString(2, "cat");
                    ps.addBatch();
                    ps.executeBatch();
                } finally {
                    SqlTrace.exitStatement();
                }
                try (PreparedStatement ps = conn.prepareStatement("SELECT name FROM items WHERE id = ?")) {
                    ps.setInt(1, 1);
                    try (ResultSet rs = ps.executeQuery()) {
                        assertTrue(rs.next());
                        assertEquals("dog", rs.getString(1));
                    }
                }
                assertThrows(SQLException.class, () -> {
                    try (Statement st = conn.createStatement()) {
                        st.executeQuery("SELECT * FROM non_existent_table");
                    }
                });
            }
        }

        assertEquals(1, acquires.get());
        assertEquals(4, events.size());
        assertEquals(SqlCommandType.OTHER, events.get(0).type());
        assertEquals(SqlCommandType.INSERT, events.get(1).type());
        assertEquals("ItemMapper.insertBatch", events.get(1).statementId());
        assertEquals(2, events.get(1).batchSize());
        assertEquals(SqlCommandType.SELECT, events.get(2).type());
        assertEquals(1, events.get(2).batchSize());
        assertTrue(events.get(3).failed());
        assertNotNull(events.get(3).errorMessage());
        assertTrue(events.get(3).errorMessage().contains("NON_EXISTENT_TABLE"));

        SqlExecutionStatistics stats = SqlExecutionStatistics.Registry.find("h2.tracing.test");
        assertNotNull(stats);
        assertEquals(4L, stats.snapshot().executions());
        assertEquals(1L, stats.snapshot().failures());

        tracingDs.destroy();
        assertNull(SqlExecutionStatistics.Registry.find("h2.tracing.test"));
    }

    @Test
    void testUnwrapAndCloseTarget() throws Exception {
        AtomicInteger closedCount = new AtomicInteger();
        DataSource closeableTarget = (DataSource) java.lang.reflect.Proxy.newProxyInstance(
                TracingDataSourceTest.class.getClassLoader(),
                new Class<?>[] { DataSource.class, AutoCloseable.class },
                (proxy, method, args) -> {
                    if ("close".equals(method.getName())) {
                        closedCount.incrementAndGet();
                        return null;
                    }
                    return null;
                }
        );

        TracingDataSource ds = new TracingDataSource(closeableTarget);
        ds.setCloseTarget(true);
        assertTrue(ds.isWrapperFor(TracingDataSource.class));
        assertSame(ds, ds.unwrap(TracingDataSource.class));

        ds.destroy();
        assertEquals(1, closedCount.get());
    }

    @Test
    void testBindParameterCaptureWhenActive() throws Exception {
        JdbcDataSource target = createH2DataSource("tracing_ds_param_test");
        TracingDataSource tracingDs = new TracingDataSource(target);
        tracingDs.initialize();

        List<List<String>> captured = new ArrayList<>();
        try (SqlTrace.Binding ignored = SqlTrace.bind(new SqlExecutionListener() {
            @Override
            public void onSqlExecuted(SqlCommandType commandType, String statementId, String sql,
                                      long elapsedNanos, int batchSize, boolean failed) {
            }

            @Override
            public void onSqlExecuted(SqlCommandType commandType, String statementId, String sql,
                                      long elapsedNanos, int batchSize, boolean failed,
                                      String errorMessage, List<String> params) {
                captured.add(params);
            }
        }, true, 20, 16)) {
            try (Connection conn = tracingDs.getConnection()) {
                try (Statement st = conn.createStatement()) {
                    st.execute("CREATE TABLE IF NOT EXISTS users (id INT PRIMARY KEY, name VARCHAR(50), note VARCHAR(50), raw VARBINARY(16))");
                }
                try (PreparedStatement ps = conn.prepareStatement(
                        "INSERT INTO users (id, name, note, raw) VALUES (?, ?, ?, ?)")) {
                    ps.setInt(1, 10);
                    ps.setString(2, "O'Reilly");
                    ps.setNull(3, Types.VARCHAR);
                    ps.setBytes(4, new byte[] { 1, 2, 3 });
                    ps.executeUpdate();

                    ps.clearParameters();
                    ps.setInt(1, 20);
                    ps.setString(2, "a very long string exceeding max length");
                    ps.setString(3, "ok");
                    ps.setBytes(4, new byte[] { 4 });
                    ps.executeUpdate();
                }
            }
        }

        assertEquals(3, captured.size());
        assertNull(captured.get(0));
        assertEquals(List.of("10", "'O''Reilly'", "NULL", "'[BLOB 3B]'"), captured.get(1));
        assertEquals("20", captured.get(2).get(0));
        assertTrue(captured.get(2).get(1).startsWith("'a very long string"));
        assertTrue(captured.get(2).get(1).endsWith("\u2026'"));
        assertEquals("'ok'", captured.get(2).get(2));
        assertEquals("'[BLOB 1B]'", captured.get(2).get(3));

        tracingDs.destroy();
    }

}
