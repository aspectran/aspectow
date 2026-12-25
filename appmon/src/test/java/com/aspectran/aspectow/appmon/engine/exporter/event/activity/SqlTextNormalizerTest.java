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

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for {@link SqlTextNormalizer}.
 */
class SqlTextNormalizerTest {

    @Test
    void testLiteralMaskingAndWhitespaceNormalization() {
        String raw = "  SELECT o1_0.id, o1_0.col2\n\tFROM owners o1_0\n\tWHERE o1_0.name = 'Alice''s' AND o1_0.age >= 30 AND o1_0.score = -5.5 ";
        String normalized = SqlTextNormalizer.normalize(raw, 1000, true);
        assertEquals("SELECT o1_0.id, o1_0.col2 FROM owners o1_0 WHERE o1_0.name = '?' AND o1_0.age >= ? AND o1_0.score = ?", normalized);
    }

    @Test
    void testCommentsPreservedInsideQuotesAndStrippedOutside() {
        String raw = "/* hint */ SELECT 'a -- b /* c */' FROM dual -- trailing comment";
        assertEquals("SELECT '?' FROM dual", SqlTextNormalizer.normalize(raw, 1000, true));

        String keptComments = SqlTextNormalizer.normalize("/* hint */ SELECT 1 FROM dual", 1000, false);
        assertEquals("/* hint */ SELECT ? FROM dual", keptComments);
    }

    @Test
    void testInClauseCollapsingAndMaxLength() {
        String raw = "SELECT * FROM items WHERE id IN (?, ?, ?, ?) AND status = 'OPEN'";
        assertEquals("SELECT * FROM items WHERE id IN (?\u2026) AND status = '?'",
                SqlTextNormalizer.normalize(raw, 1000, true));

        String truncated = SqlTextNormalizer.normalize("SELECT * FROM very_long_table_name", 12, true);
        assertNotNullLength(truncated, 12);
        assertTrue(truncated.endsWith("\u2026"));

        assertNull(SqlTextNormalizer.normalize(null, 100, true));
    }

    private void assertNotNullLength(String s, int expectedLength) {
        assertEquals(expectedLength, s.length());
    }

}
