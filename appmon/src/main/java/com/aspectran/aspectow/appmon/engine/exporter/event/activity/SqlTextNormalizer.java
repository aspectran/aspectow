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

import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

/**
 * Single-pass SQL text normalizer applied lazily when emitting abnormal SQL traces.
 * Masks literal values, collapses repeated {@code IN (?, ...)} placeholders,
 * normalizes whitespace, optionally strips SQL comments, and enforces a max length.
 */
public final class SqlTextNormalizer {

    private SqlTextNormalizer() {
    }

    /**
     * Normalizes the given SQL text according to the provided options, masking literals
     * and collapsing repeated {@code IN (?, ...)} lists.
     * @param sql the raw SQL string, may be {@code null}
     * @param maxLength maximum allowed output length
     * @param stripComments whether to strip {@code --} and {@code /* ... *\/} comments
     * @return the normalized SQL string, or {@code null} if input was {@code null}
     */
    @Nullable
    public static String normalize(@Nullable String sql, int maxLength, boolean stripComments) {
        return normalize(sql, maxLength, stripComments, true);
    }

    /**
     * Normalizes the given SQL text according to the provided options.
     * @param sql the raw SQL string, may be {@code null}
     * @param maxLength maximum allowed output length
     * @param stripComments whether to strip {@code --} and {@code /* ... *\/} comments
     * @param maskLiterals {@code true} to mask string/numeric literals and collapse {@code IN} lists;
     *                     {@code false} to preserve exact literals and placeholder counts for bound parameter replay
     * @return the normalized SQL string, or {@code null} if input was {@code null}
     */
    @Nullable
    public static String normalize(@Nullable String sql, int maxLength, boolean stripComments, boolean maskLiterals) {
        if (sql == null) {
            return null;
        }
        String sanitized = sanitize(sql, stripComments, maskLiterals);
        String result = (maskLiterals ? collapseInLists(sanitized) : sanitized);
        if (maxLength > 0 && result.length() > maxLength) {
            return result.substring(0, maxLength - 1) + "\u2026";
        }
        return result;
    }

    @NonNull
    private static String sanitize(@NonNull String sql, boolean stripComments, boolean maskLiterals) {
        int len = sql.length();
        StringBuilder sb = new StringBuilder(Math.min(len, 512));
        boolean pendingSpace = false;
        int i = 0;

        while (i < len) {
            char c = sql.charAt(i);

            // Whitespace
            if (Character.isWhitespace(c)) {
                if (!sb.isEmpty()) {
                    pendingSpace = true;
                }
                i++;
                continue;
            }

            // Line comment (-- ...)
            if (c == '-' && i + 1 < len && sql.charAt(i + 1) == '-') {
                if (stripComments) {
                    i += 2;
                    while (i < len && sql.charAt(i) != '\n' && sql.charAt(i) != '\r') {
                        i++;
                    }
                    if (!sb.isEmpty()) {
                        pendingSpace = true;
                    }
                    continue;
                }
            }

            // Block comment (/* ... */)
            if (c == '/' && i + 1 < len && sql.charAt(i + 1) == '*') {
                if (stripComments) {
                    i += 2;
                    while (i + 1 < len && !(sql.charAt(i) == '*' && sql.charAt(i + 1) == '/')) {
                        i++;
                    }
                    i = (i + 1 < len ? i + 2 : len);
                    if (!sb.isEmpty()) {
                        pendingSpace = true;
                    }
                    continue;
                }
            }

            if (pendingSpace) {
                sb.append(' ');
                pendingSpace = false;
            }

            // Single-quoted string literal -> '?' (or preserved verbatim when maskLiterals is false)
            if (c == '\'') {
                if (maskLiterals) {
                    sb.append("'?'");
                } else {
                    sb.append(c);
                }
                i++;
                while (i < len) {
                    char sc = sql.charAt(i);
                    if (!maskLiterals) {
                        sb.append(sc);
                    }
                    if (sc == '\\' && i + 1 < len) {
                        if (!maskLiterals) {
                            sb.append(sql.charAt(i + 1));
                        }
                        i += 2;
                    } else if (sc == '\'') {
                        if (i + 1 < len && sql.charAt(i + 1) == '\'') {
                            if (!maskLiterals) {
                                sb.append('\'');
                            }
                            i += 2;
                        } else {
                            i++;
                            break;
                        }
                    } else {
                        i++;
                    }
                }
                continue;
            }

            // Double-quoted identifier (preserve verbatim)
            if (c == '"') {
                sb.append(c);
                i++;
                while (i < len) {
                    char dc = sql.charAt(i);
                    sb.append(dc);
                    if (dc == '"') {
                        if (i + 1 < len && sql.charAt(i + 1) == '"') {
                            sb.append('"');
                            i += 2;
                        } else {
                            i++;
                            break;
                        }
                    } else {
                        i++;
                    }
                }
                continue;
            }

            // Standalone numeric literal -> ?
            if (maskLiterals && isNumericLiteralStart(sql, i, len, sb)) {
                sb.append('?');
                i = skipNumericLiteral(sql, i, len);
                continue;
            }

            sb.append(c);
            i++;
        }

        return sb.toString();
    }

    private static boolean isNumericLiteralStart(@NonNull String sql, int i, int len, StringBuilder sb) {
        char c = sql.charAt(i);
        int digitStart = i;
        if (c == '-') {
            if (i + 1 >= len || !isAsciiDigit(sql.charAt(i + 1))) {
                return false;
            }
            // Only treat '-' as unary negative sign when preceded by delimiter/operator/whitespace
            if (i > 0) {
                char prev = sql.charAt(i - 1);
                if (isIdentifierChar(prev) || prev == ')' || prev == ']' || prev == '\'' || prev == '"') {
                    return false;
                }
            }
            digitStart = i + 1;
        } else if (!isAsciiDigit(c)) {
            return false;
        }

        if (i > 0 && isIdentifierChar(sql.charAt(i - 1))) {
            return false;
        }
        // Check end of numeric token so identifiers starting with digits are untouched
        int end = skipNumericDigitsAndDecimal(sql, digitStart, len);
        return (end >= len || !isIdentifierChar(sql.charAt(end)));
    }

    private static int skipNumericLiteral(@NonNull String sql, int i, int len) {
        int pos = (sql.charAt(i) == '-' ? i + 1 : i);
        return skipNumericDigitsAndDecimal(sql, pos, len);
    }

    private static int skipNumericDigitsAndDecimal(String sql, int pos, int len) {
        while (pos < len && isAsciiDigit(sql.charAt(pos))) {
            pos++;
        }
        if (pos + 1 < len && sql.charAt(pos) == '.' && isAsciiDigit(sql.charAt(pos + 1))) {
            pos++;
            while (pos < len && isAsciiDigit(sql.charAt(pos))) {
                pos++;
            }
        }
        return pos;
    }

    private static boolean isAsciiDigit(char c) {
        return (c >= '0' && c <= '9');
    }

    private static boolean isIdentifierChar(char c) {
        return ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                (c >= '0' && c <= '9') || c == '_' || c == '$');
    }

    @NonNull
    private static String collapseInLists(@NonNull String sql) {
        int len = sql.length();
        StringBuilder sb = new StringBuilder(len);
        int i = 0;
        while (i < len) {
            char c = sql.charAt(i);
            if (c == '\'' || c == '"') {
                char quote = c;
                sb.append(c);
                i++;
                while (i < len) {
                    char qc = sql.charAt(i);
                    sb.append(qc);
                    i++;
                    if (qc == quote) {
                        break;
                    }
                }
                continue;
            }
            if ((c == 'i' || c == 'I') && i + 1 < len &&
                    (sql.charAt(i + 1) == 'n' || sql.charAt(i + 1) == 'N') &&
                    (i == 0 || !isIdentifierChar(sql.charAt(i - 1))) &&
                    (i + 2 < len && !isIdentifierChar(sql.charAt(i + 2)))) {
                int j = i + 2;
                while (j < len && sql.charAt(j) == ' ') {
                    j++;
                }
                if (j < len && sql.charAt(j) == '(') {
                    int closeIdx = findSimplePlaceholderListEnd(sql, j + 1, len);
                    if (closeIdx > j + 1) {
                        sb.append(sql, i, j + 1);
                        sb.append("?\u2026)");
                        i = closeIdx + 1;
                        continue;
                    }
                }
            }
            sb.append(c);
            i++;
        }
        return sb.toString();
    }

    private static int findSimplePlaceholderListEnd(String sql, int start, int len) {
        int placeholders = 0;
        int i = start;
        while (i < len) {
            char c = sql.charAt(i);
            if (c == '?') {
                placeholders++;
                i++;
            } else if (c == ',' || c == ' ') {
                i++;
            } else if (c == ')') {
                return (placeholders > 1 ? i : -1);
            } else {
                return -1;
            }
        }
        return -1;
    }

}
