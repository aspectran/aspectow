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

import org.jspecify.annotations.Nullable;

import java.util.List;

/**
 * Listener notified when a SQL statement or connection acquisition occurs
 * on the current thread.
 */
public interface SqlExecutionListener {

    /**
     * Called after a JDBC connection has been acquired from the pool or driver.
     * @param acquireNanos time spent waiting for the connection in nanoseconds
     * @param failed whether acquiring the connection failed with an exception
     */
    default void onConnectionAcquired(long acquireNanos, boolean failed) {
    }

    /**
     * Called after a JDBC connection has been acquired from the pool or driver,
     * optionally providing a concise error description when acquisition failed.
     * @param acquireNanos time spent waiting for the connection in nanoseconds
     * @param failed whether acquiring the connection failed with an exception
     * @param errorMessage a concise error summary if {@code failed} is {@code true}, or {@code null}
     */
    default void onConnectionAcquired(long acquireNanos, boolean failed, @Nullable String errorMessage) {
        onConnectionAcquired(acquireNanos, failed);
    }

    /**
     * Called after a SQL statement has been executed.
     * @param commandType the SQL command type
     * @param statementId the logical statement identifier (e.g. MyBatis mapped statement ID), or {@code null}
     * @param sql the SQL text with bind placeholders, or {@code null}
     * @param elapsedNanos the execution time in nanoseconds, or {@code -1} if not measurable
     * @param batchSize number of batched entries if executed via batch ({@code 1} for normal execution)
     * @param failed whether the execution ended with an exception
     */
    void onSqlExecuted(SqlCommandType commandType,
                       @Nullable String statementId,
                       @Nullable String sql,
                       long elapsedNanos,
                       int batchSize,
                       boolean failed);

    /**
     * Called after a SQL statement has been executed, optionally providing a concise
     * error description when execution failed.
     * @param commandType the SQL command type
     * @param statementId the logical statement identifier (e.g. MyBatis mapped statement ID), or {@code null}
     * @param sql the SQL text with bind placeholders, or {@code null}
     * @param elapsedNanos the execution time in nanoseconds, or {@code -1} if not measurable
     * @param batchSize number of batched entries if executed via batch ({@code 1} for normal execution)
     * @param failed whether the execution ended with an exception
     * @param errorMessage a concise error summary if {@code failed} is {@code true}, or {@code null}
     */
    default void onSqlExecuted(SqlCommandType commandType,
                               @Nullable String statementId,
                               @Nullable String sql,
                               long elapsedNanos,
                               int batchSize,
                               boolean failed,
                               @Nullable String errorMessage) {
        onSqlExecuted(commandType, statementId, sql, elapsedNanos, batchSize, failed);
    }

    /**
     * Called after a SQL statement has been executed, optionally providing both an
     * error description and captured bind parameter literals when parameter capture is active.
     * @param commandType the SQL command type
     * @param statementId the logical statement identifier (e.g. MyBatis mapped statement ID), or {@code null}
     * @param sql the SQL text with bind placeholders, or {@code null}
     * @param elapsedNanos the execution time in nanoseconds, or {@code -1} if not measurable
     * @param batchSize number of batched entries if executed via batch ({@code 1} for normal execution)
     * @param failed whether the execution ended with an exception
     * @param errorMessage a concise error summary if {@code failed} is {@code true}, or {@code null}
     * @param params captured bind parameter literals in positional order, or {@code null}
     */
    default void onSqlExecuted(SqlCommandType commandType,
                               @Nullable String statementId,
                               @Nullable String sql,
                               long elapsedNanos,
                               int batchSize,
                               boolean failed,
                               @Nullable String errorMessage,
                               @Nullable List<String> params) {
        onSqlExecuted(commandType, statementId, sql, elapsedNanos, batchSize, failed, errorMessage);
    }

}
