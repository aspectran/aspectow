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

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for {@link SqlTrace}.
 */
class SqlTraceTest {

    @Test
    void testBindNestedAndCleanup() {
        assertFalse(SqlTrace.isActive());

        List<String> outerEvents = new ArrayList<>();
        List<String> innerEvents = new ArrayList<>();

        try (SqlTrace.Binding outer = SqlTrace.bind((type, id, sql, nanos, batch, failed) -> outerEvents.add(sql))) {
            assertTrue(SqlTrace.isActive());
            SqlTrace.recordSql(SqlCommandType.SELECT, null, "select 1", 100L, 1, false);

            try (SqlTrace.Binding inner = SqlTrace.bind((type, id, sql, nanos, batch, failed) -> innerEvents.add(sql))) {
                assertTrue(SqlTrace.isActive());
                SqlTrace.recordSql(SqlCommandType.SELECT, null, "select 2", 200L, 1, false);
            }

            assertTrue(SqlTrace.isActive());
            SqlTrace.recordSql(SqlCommandType.SELECT, null, "select 3", 300L, 1, false);
        }

        assertFalse(SqlTrace.isActive());
        assertEquals(List.of("select 1", "select 2", "select 3"), outerEvents);
        assertEquals(List.of("select 2"), innerEvents);
    }

    @Test
    void testFaultyListenerDoesNotBreakExecutionOrOtherListeners() {
        List<String> received = new ArrayList<>();

        try (SqlTrace.Binding outer = SqlTrace.bind((type, id, sql, nanos, batch, failed) -> received.add(sql));
             SqlTrace.Binding faulty = SqlTrace.bind((type, id, sql, nanos, batch, failed) -> {
                 throw new IllegalStateException("Listener failure");
             })) {
            SqlTrace.recordSql(SqlCommandType.INSERT, null, "insert into t values (?)", 50L, 1, false);
        }

        assertFalse(SqlTrace.isActive());
        assertEquals(List.of("insert into t values (?)"), received);
    }

    @Test
    void testStatementStackNestingAndCleanup() {
        assertNull(SqlTrace.currentStatementId());

        SqlTrace.enterStatement("mapper.outer");
        assertEquals("mapper.outer", SqlTrace.currentStatementId());

        SqlTrace.enterStatement("mapper.inner");
        assertEquals("mapper.inner", SqlTrace.currentStatementId());

        SqlTrace.exitStatement();
        assertEquals("mapper.outer", SqlTrace.currentStatementId());

        SqlTrace.exitStatement();
        assertNull(SqlTrace.currentStatementId());
    }

    @Test
    void testFormatErrorAndRecordSqlWithErrorMessage() {
        List<String> errors = new ArrayList<>();
        try (SqlTrace.Binding ignored = SqlTrace.bind(new SqlExecutionListener() {
            @Override
            public void onSqlExecuted(SqlCommandType commandType, String statementId, String sql,
                                      long elapsedNanos, int batchSize, boolean failed) {
            }

            @Override
            public void onSqlExecuted(SqlCommandType commandType, String statementId, String sql,
                                      long elapsedNanos, int batchSize, boolean failed, String errorMessage) {
                if (failed) {
                    errors.add(errorMessage);
                }
            }
        })) {
            String formatted = SqlTrace.formatError(new IllegalStateException("line1\n  line2\tline3"));
            assertEquals("IllegalStateException: line1 line2 line3", formatted);
            SqlTrace.recordSql(SqlCommandType.INSERT, "AccountMapper.insert", "insert into account ...",
                    100L, 1, true, formatted);
        }

        assertEquals(List.of("IllegalStateException: line1 line2 line3"), errors);
    }

}
