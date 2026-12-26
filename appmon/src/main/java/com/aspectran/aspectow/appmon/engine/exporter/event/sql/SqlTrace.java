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

import com.aspectran.utils.Assert;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayDeque;
import java.util.Deque;

/**
 * Thread-scoped facade that dispatches SQL execution and connection acquisition events
 * to the {@link SqlExecutionListener} bound to the current thread.
 */
public final class SqlTrace {

    private static final int MAX_ERROR_MESSAGE_LENGTH = 500;

    private static final Logger logger = LoggerFactory.getLogger(SqlTrace.class);

    private static final ThreadLocal<Binding> current = new ThreadLocal<>();

    private static final ThreadLocal<Deque<String>> statementStack = new ThreadLocal<>();

    private SqlTrace() {
    }

    /**
     * Returns whether a listener is currently bound to the current thread.
     * @return {@code true} if a listener is active on the current thread
     */
    public static boolean isActive() {
        return (current.get() != null);
    }

    /**
     * Binds the given listener to the current thread, chaining the previous binding
     * as its parent so that nested scopes propagate events outward.
     * @param listener the listener to bind
     * @return a closable handle that restores the previous binding
     */
    @NonNull
    public static Binding bind(@NonNull SqlExecutionListener listener) {
        Assert.notNull(listener, "listener must not be null");
        Binding binding = new Binding(listener, current.get());
        current.set(binding);
        return binding;
    }

    /**
     * Dispatches a connection acquisition event to the bound listener chain.
     * @param acquireNanos time spent waiting for the connection in nanoseconds
     * @param failed whether acquiring the connection failed
     */
    public static void recordConnectionAcquire(long acquireNanos, boolean failed) {
        recordConnectionAcquire(acquireNanos, failed, null);
    }

    /**
     * Dispatches a connection acquisition event to the bound listener chain.
     * @param acquireNanos time spent waiting for the connection in nanoseconds
     * @param failed whether acquiring the connection failed
     * @param errorMessage concise error summary if failed, or {@code null}
     */
    public static void recordConnectionAcquire(long acquireNanos, boolean failed, @Nullable String errorMessage) {
        Binding binding = current.get();
        while (binding != null) {
            try {
                binding.listener.onConnectionAcquired(acquireNanos, failed, errorMessage);
            } catch (RuntimeException e) {
                if (logger.isDebugEnabled()) {
                    logger.debug("Ignoring exception from SqlExecutionListener.onConnectionAcquired", e);
                }
            }
            binding = binding.parent;
        }
    }

    /**
     * Dispatches a SQL execution event to the bound listener chain.
     * Does nothing if no listener is bound.
     * @param commandType the SQL command type
     * @param statementId the logical statement identifier, or {@code null}
     * @param sql the SQL text, or {@code null}
     * @param elapsedNanos execution duration in nanoseconds, or {@code -1} if unavailable
     * @param batchSize batch entry count ({@code 1} for non-batch execution)
     * @param failed whether execution threw an exception
     */
    public static void recordSql(@NonNull SqlCommandType commandType,
                                 @Nullable String statementId,
                                 @Nullable String sql,
                                 long elapsedNanos,
                                 int batchSize,
                                 boolean failed) {
        recordSql(commandType, statementId, sql, elapsedNanos, batchSize, failed, null);
    }

    /**
     * Dispatches a SQL execution event to the bound listener chain.
     * Does nothing if no listener is bound.
     * @param commandType the SQL command type
     * @param statementId the logical statement identifier, or {@code null}
     * @param sql the SQL text, or {@code null}
     * @param elapsedNanos execution duration in nanoseconds, or {@code -1} if unavailable
     * @param batchSize batch entry count ({@code 1} for non-batch execution)
     * @param failed whether execution threw an exception
     * @param errorMessage concise error summary if failed, or {@code null}
     */
    public static void recordSql(@NonNull SqlCommandType commandType,
                                 @Nullable String statementId,
                                 @Nullable String sql,
                                 long elapsedNanos,
                                 int batchSize,
                                 boolean failed,
                                 @Nullable String errorMessage) {
        Binding binding = current.get();
        while (binding != null) {
            try {
                binding.listener.onSqlExecuted(commandType, statementId, sql,
                        elapsedNanos, batchSize, failed, errorMessage);
            } catch (RuntimeException e) {
                if (logger.isDebugEnabled()) {
                    logger.debug("Ignoring exception from SqlExecutionListener.onSqlExecuted", e);
                }
            }
            binding = binding.parent;
        }
    }

    /**
     * Formats a {@link Throwable} into a concise single-line summary suitable for SQL trace display.
     * @param error the thrown error or exception, may be {@code null}
     * @return the formatted summary, or {@code null} if {@code error} is {@code null}
     */
    @Nullable
    public static String formatError(@Nullable Throwable error) {
        if (error == null) {
            return null;
        }
        String type = error.getClass().getSimpleName();
        if (type.isEmpty()) {
            type = error.getClass().getName();
        }
        String normalized = normalizeErrorText(error.getMessage());
        String formatted = (normalized != null && !normalized.isEmpty() ? type + ": " + normalized : type);
        if (formatted.length() > MAX_ERROR_MESSAGE_LENGTH) {
            return formatted.substring(0, MAX_ERROR_MESSAGE_LENGTH - 1) + "\u2026";
        }
        return formatted;
    }

    @Nullable
    private static String normalizeErrorText(@Nullable String message) {
        if (message == null || message.isEmpty()) {
            return null;
        }
        int len = message.length();
        StringBuilder sb = new StringBuilder(Math.min(len, MAX_ERROR_MESSAGE_LENGTH));
        boolean pendingSpace = false;
        for (int i = 0; i < len; i++) {
            char c = message.charAt(i);
            if (Character.isWhitespace(c)) {
                if (!sb.isEmpty()) {
                    pendingSpace = true;
                }
            } else {
                if (pendingSpace) {
                    sb.append(' ');
                    pendingSpace = false;
                }
                sb.append(c);
                if (sb.length() >= MAX_ERROR_MESSAGE_LENGTH) {
                    break;
                }
            }
        }
        return sb.toString();
    }

    /**
     * Pushes a logical statement identifier onto the current thread's stack
     * so lower JDBC instrumentation layers can tag their measurements.
     * @param statementId the statement identifier, may be {@code null}
     */
    public static void enterStatement(@Nullable String statementId) {
        Deque<String> stack = statementStack.get();
        if (stack == null) {
            stack = new ArrayDeque<>(4);
            statementStack.set(stack);
        }
        stack.push(statementId != null ? statementId : "");
    }

    /**
     * Pops the most recently pushed logical statement identifier from the current
     * thread's stack and clears the thread-local when the stack becomes empty.
     */
    public static void exitStatement() {
        Deque<String> stack = statementStack.get();
        if (stack != null) {
            if (!stack.isEmpty()) {
                stack.pop();
            }
            if (stack.isEmpty()) {
                statementStack.remove();
            }
        }
    }

    /**
     * Returns the current logical statement identifier on the current thread,
     * or {@code null} if none is set.
     * @return the current statement identifier, or {@code null}
     */
    @Nullable
    public static String currentStatementId() {
        Deque<String> stack = statementStack.get();
        if (stack == null || stack.isEmpty()) {
            return null;
        }
        String id = stack.peek();
        return (id != null && !id.isEmpty() ? id : null);
    }

    /**
     * Handle representing an active {@link SqlTrace} listener binding on a thread.
     */
    public static final class Binding implements AutoCloseable {

        private final SqlExecutionListener listener;

        private final Binding parent;

        private boolean closed;

        private Binding(SqlExecutionListener listener, Binding parent) {
            this.listener = listener;
            this.parent = parent;
        }

        @Override
        public void close() {
            if (!closed) {
                closed = true;
                if (parent != null) {
                    current.set(parent);
                } else {
                    current.remove();
                }
            }
        }

    }

}
