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

import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

import java.util.Locale;

/**
 * Utility for inferring {@link SqlCommandType} from SQL text.
 */
public final class SqlCommandTypes {

    private SqlCommandTypes() {
    }

    /**
     * Infers the {@link SqlCommandType} from the leading keyword of the given SQL string,
     * skipping leading whitespace and SQL comments. Common table expressions starting with
     * {@code WITH} are classified as {@link SqlCommandType#SELECT} unless a top-level
     * write keyword is absent and the CTE defaults to query semantics.
     * @param sql the SQL statement text, may be {@code null}
     * @return the inferred {@link SqlCommandType}
     */
    public static SqlCommandType infer(@Nullable String sql) {
        if (sql == null || sql.isEmpty()) {
            return SqlCommandType.OTHER;
        }
        int len = sql.length();
        int idx = skipWhitespaceAndComments(sql, 0, len);
        if (idx >= len) {
            return SqlCommandType.OTHER;
        }
        String keyword = readKeyword(sql, idx, len);
        if ("with".equals(keyword)) {
            return inferCteCommandType(sql, idx + 4, len);
        }
        return fromKeyword(keyword);
    }

    private static SqlCommandType fromKeyword(@NonNull String keyword) {
        return switch (keyword) {
            case "select", "values", "show", "explain", "describe", "desc" -> SqlCommandType.SELECT;
            case "insert", "merge", "replace" -> SqlCommandType.INSERT;
            case "update" -> SqlCommandType.UPDATE;
            case "delete" -> SqlCommandType.DELETE;
            default -> SqlCommandType.OTHER;
        };
    }

    private static SqlCommandType inferCteCommandType(String sql, int start, int len) {
        int depth = 0;
        boolean inSingleQuote = false;
        boolean inDoubleQuote = false;
        int i = start;
        while (i < len) {
            i = skipWhitespaceAndComments(sql, i, len);
            if (i >= len) {
                break;
            }
            char c = sql.charAt(i);
            if (c == '\'' && !inDoubleQuote) {
                inSingleQuote = !inSingleQuote;
                i++;
                continue;
            }
            if (c == '"' && !inSingleQuote) {
                inDoubleQuote = !inDoubleQuote;
                i++;
                continue;
            }
            if (inSingleQuote || inDoubleQuote) {
                i++;
                continue;
            }
            if (c == '(') {
                depth++;
                i++;
            } else if (c == ')') {
                if (depth > 0) {
                    depth--;
                }
                i++;
            } else if (depth == 0 && Character.isLetter(c)) {
                String word = readKeyword(sql, i, len);
                SqlCommandType type = fromKeyword(word);
                if (type != SqlCommandType.OTHER) {
                    return type;
                }
                i += word.length();
            } else {
                i++;
            }
        }
        return SqlCommandType.SELECT;
    }

    private static int skipWhitespaceAndComments(String sql, int idx, int len) {
        while (idx < len) {
            char c = sql.charAt(idx);
            if (Character.isWhitespace(c)) {
                idx++;
            } else if (c == '-' && idx + 1 < len && sql.charAt(idx + 1) == '-') {
                idx += 2;
                while (idx < len && sql.charAt(idx) != '\n' && sql.charAt(idx) != '\r') {
                    idx++;
                }
            } else if (c == '/' && idx + 1 < len && sql.charAt(idx + 1) == '*') {
                idx += 2;
                while (idx + 1 < len && !(sql.charAt(idx) == '*' && sql.charAt(idx + 1) == '/')) {
                    idx++;
                }
                idx = (idx + 1 < len ? idx + 2 : len);
            } else {
                break;
            }
        }
        return idx;
    }

    private static @NonNull String readKeyword(String sql, int idx, int len) {
        int end = idx;
        while (end < len && Character.isLetter(sql.charAt(end))) {
            end++;
        }
        return sql.substring(idx, end).toLowerCase(Locale.ROOT);
    }

}
