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

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * Test case for {@link SqlCommandTypes}.
 */
class SqlCommandTypesTest {

    @Test
    void testInferBasicAndCommentedStatements() {
        assertEquals(SqlCommandType.SELECT, SqlCommandTypes.infer("  select * from owners"));
        assertEquals(SqlCommandType.SELECT, SqlCommandTypes.infer("/* load owner */\n-- comment\nSELECT id FROM owners"));
        assertEquals(SqlCommandType.INSERT, SqlCommandTypes.infer("INSERT INTO pets VALUES (?, ?)"));
        assertEquals(SqlCommandType.UPDATE, SqlCommandTypes.infer("\tupdate visits set description = ?"));
        assertEquals(SqlCommandType.DELETE, SqlCommandTypes.infer("DELETE FROM items WHERE id = ?"));
        assertEquals(SqlCommandType.OTHER, SqlCommandTypes.infer("CREATE TABLE temp (id INT)"));
        assertEquals(SqlCommandType.OTHER, SqlCommandTypes.infer(null));
        assertEquals(SqlCommandType.OTHER, SqlCommandTypes.infer("   "));
    }

    @Test
    void testInferCteStatements() {
        assertEquals(SqlCommandType.SELECT, SqlCommandTypes.infer(
                "WITH active_owners AS (SELECT id FROM owners) SELECT * FROM active_owners"));
        assertEquals(SqlCommandType.DELETE, SqlCommandTypes.infer(
                "WITH stale AS (SELECT id FROM logs) DELETE FROM logs WHERE id IN (SELECT id FROM stale)"));
    }

}
