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
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlCommandTypes;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlExecutionStatistics;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlTrace;
import com.aspectran.core.component.bean.ablility.DisposableBean;
import com.aspectran.core.component.bean.ablility.InitializableBean;
import com.aspectran.core.component.bean.aware.ActivityContextAware;
import com.aspectran.core.context.ActivityContext;
import com.aspectran.utils.Assert;
import com.aspectran.utils.StringUtils;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

import javax.sql.DataSource;
import java.io.PrintWriter;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.SQLFeatureNotSupportedException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.logging.Logger;

/**
 * A delegating {@link DataSource} wrapper that measures connection acquisition times
 * and JDBC statement execution times, forwarding events to {@link SqlTrace} and
 * {@link SqlExecutionStatistics}.
 */
public class TracingDataSource implements DataSource, ActivityContextAware, InitializableBean, DisposableBean {

    private static final long DEFAULT_SLOW_THRESHOLD_MILLIS = 200L;

    private final DataSource targetDataSource;

    private ActivityContext activityContext;

    private volatile boolean enabled = true;

    private boolean closeTarget;

    private boolean statisticsEnabled;

    private String statisticsName;

    private long slowThresholdMillis = DEFAULT_SLOW_THRESHOLD_MILLIS;

    private volatile String resolvedStatisticsName;

    private volatile SqlExecutionStatistics statistics;

    /**
     * Instantiates a new {@code TracingDataSource} wrapping the given {@link DataSource}.
     * @param targetDataSource the underlying target data source
     */
    public TracingDataSource(@NonNull DataSource targetDataSource) {
        Assert.notNull(targetDataSource, "targetDataSource must not be null");
        this.targetDataSource = targetDataSource;
    }

    /**
     * Returns the underlying target {@link DataSource}.
     * @return the target data source
     */
    @NonNull
    public DataSource getTargetDataSource() {
        return targetDataSource;
    }

    @Override
    public void setActivityContext(@NonNull ActivityContext context) {
        this.activityContext = context;
    }

    /**
     * Returns whether JDBC tracing is enabled.
     * @return {@code true} if enabled
     */
    public boolean isEnabled() {
        return enabled;
    }

    /**
     * Sets whether JDBC tracing is enabled (defaults to {@code true}).
     * @param enabled {@code true} to enable tracing
     */
    public void setEnabled(boolean enabled) {
        this.enabled = enabled;
    }

    /**
     * Returns whether destroying this wrapper closes the target {@link DataSource}.
     * @return {@code true} if the target data source is closed on destroy
     */
    public boolean isCloseTarget() {
        return closeTarget;
    }

    /**
     * Sets whether destroying this wrapper closes the target {@link DataSource}
     * when it implements {@link AutoCloseable} (defaults to {@code false}).
     * @param closeTarget {@code true} to close the target data source on destroy
     */
    public void setCloseTarget(boolean closeTarget) {
        this.closeTarget = closeTarget;
    }

    /**
     * Returns whether cumulative statistics collection is enabled.
     * @return {@code true} if statistics collection is enabled
     */
    public boolean isStatisticsEnabled() {
        return statisticsEnabled;
    }

    /**
     * Sets whether cumulative {@link SqlExecutionStatistics} collection is enabled.
     * @param statisticsEnabled {@code true} to enable statistics collection
     */
    public void setStatisticsEnabled(boolean statisticsEnabled) {
        this.statisticsEnabled = statisticsEnabled;
    }

    /**
     * Returns the configured registry name for {@link SqlExecutionStatistics}.
     * @return the statistics name, or {@code null}
     */
    @Nullable
    public String getStatisticsName() {
        return statisticsName;
    }

    /**
     * Sets the registry name under which {@link SqlExecutionStatistics} is published.
     * Defaults to the {@link ActivityContext} name if unset.
     * @param statisticsName the statistics registry name
     */
    public void setStatisticsName(@Nullable String statisticsName) {
        this.statisticsName = statisticsName;
    }

    /**
     * Returns the slow query threshold in milliseconds for statistics counting.
     * @return the slow query threshold in milliseconds
     */
    public long getSlowThresholdMillis() {
        return slowThresholdMillis;
    }

    /**
     * Sets the slow query threshold in milliseconds for statistics counting.
     * @param slowThresholdMillis slow query threshold in milliseconds
     */
    public void setSlowThresholdMillis(long slowThresholdMillis) {
        this.slowThresholdMillis = slowThresholdMillis;
        SqlExecutionStatistics stats = this.statistics;
        if (stats != null) {
            stats.setSlowThresholdMillis(slowThresholdMillis);
        }
    }

    /**
     * Returns the active {@link SqlExecutionStatistics} instance, or {@code null} if disabled.
     * @return the statistics instance, or {@code null}
     */
    @Nullable
    public SqlExecutionStatistics getStatistics() {
        return statistics;
    }

    @Override
    public void initialize() throws Exception {
        if (statisticsEnabled) {
            String name = statisticsName;
            if (!StringUtils.hasText(name) && activityContext != null) {
                name = activityContext.getName();
            }
            if (!StringUtils.hasText(name)) {
                name = "default";
            }
            this.resolvedStatisticsName = name;
            this.statistics = SqlExecutionStatistics.Registry.register(name, slowThresholdMillis);
        }
    }

    @Override
    public void destroy() throws Exception {
        SqlExecutionStatistics stats = this.statistics;
        if (stats != null) {
            SqlExecutionStatistics.Registry.release(resolvedStatisticsName, stats);
            this.statistics = null;
        }
        if (closeTarget && targetDataSource instanceof AutoCloseable closeable) {
            closeable.close();
        }
    }

    @Override
    public Connection getConnection() throws SQLException {
        return acquireConnection(null, null, false);
    }

    @Override
    public Connection getConnection(String username, String password) throws SQLException {
        return acquireConnection(username, password, true);
    }

    private Connection acquireConnection(String username, String password, boolean withCredentials)
            throws SQLException {
        SqlExecutionStatistics stats = this.statistics;
        boolean traceActive = SqlTrace.isActive();
        if (!enabled || (!traceActive && stats == null)) {
            return (withCredentials ?
                    targetDataSource.getConnection(username, password) :
                    targetDataSource.getConnection());
        }
        long startNanos = System.nanoTime();
        boolean failed = false;
        String errorMessage = null;
        Connection connection;
        try {
            connection = (withCredentials ?
                    targetDataSource.getConnection(username, password) :
                    targetDataSource.getConnection());
        } catch (SQLException | RuntimeException | Error e) {
            failed = true;
            if (traceActive) {
                errorMessage = SqlTrace.formatError(e);
            }
            throw e;
        } finally {
            long acquireNanos = System.nanoTime() - startNanos;
            if (stats != null) {
                stats.recordConnectionAcquire(acquireNanos, failed);
            }
            if (traceActive) {
                SqlTrace.recordConnectionAcquire(acquireNanos, failed, errorMessage);
            }
        }
        return wrapConnection(connection);
    }

    @NonNull
    private Connection wrapConnection(@NonNull Connection connection) {
        return (Connection) Proxy.newProxyInstance(
                Connection.class.getClassLoader(),
                new Class<?>[] { Connection.class },
                new ConnectionInvocationHandler(connection)
        );
    }

    @Override
    public PrintWriter getLogWriter() throws SQLException {
        return targetDataSource.getLogWriter();
    }

    @Override
    public void setLogWriter(PrintWriter out) throws SQLException {
        targetDataSource.setLogWriter(out);
    }

    @Override
    public void setLoginTimeout(int seconds) throws SQLException {
        targetDataSource.setLoginTimeout(seconds);
    }

    @Override
    public int getLoginTimeout() throws SQLException {
        return targetDataSource.getLoginTimeout();
    }

    @Override
    public Logger getParentLogger() throws SQLFeatureNotSupportedException {
        return targetDataSource.getParentLogger();
    }

    @Override
    public <T> T unwrap(@NonNull Class<T> iface) throws SQLException {
        if (iface.isInstance(this)) {
            return iface.cast(this);
        }
        if (iface.isInstance(targetDataSource)) {
            return iface.cast(targetDataSource);
        }
        return targetDataSource.unwrap(iface);
    }

    @Override
    public boolean isWrapperFor(@NonNull Class<?> iface) throws SQLException {
        return (iface.isInstance(this) || iface.isInstance(targetDataSource) || targetDataSource.isWrapperFor(iface));
    }

    private final class ConnectionInvocationHandler implements InvocationHandler {

        private final Connection target;

        private ConnectionInvocationHandler(Connection target) {
            this.target = target;
        }

        @Override
        public Object invoke(Object proxy, @NonNull Method method, Object[] args) throws Throwable {
            String name = method.getName();
            switch (name) {
                case "toString":
                    return "TracingConnection[" + target + "]";
                case "hashCode":
                    return System.identityHashCode(proxy);
                case "equals":
                    return (proxy == args[0]);
                case "unwrap":
                    Class<?> iface = (Class<?>) args[0];
                    if (iface.isInstance(proxy)) {
                        return iface.cast(proxy);
                    }
                    if (iface.isInstance(target)) {
                        return iface.cast(target);
                    }
                    return target.unwrap(iface);
                case "isWrapperFor":
                    Class<?> checkIface = (Class<?>) args[0];
                    return (checkIface.isInstance(proxy) || checkIface.isInstance(target) ||
                            target.isWrapperFor(checkIface));
                default:
                    break;
            }

            Object result = invokeTarget(target, method, args);
            if (result instanceof CallableStatement cs) {
                String sql = (args != null && args.length > 0 && args[0] instanceof String s ? s : null);
                return wrapStatement(cs, CallableStatement.class, sql);
            }
            if (result instanceof PreparedStatement ps) {
                String sql = (args != null && args.length > 0 && args[0] instanceof String s ? s : null);
                return wrapStatement(ps, PreparedStatement.class, sql);
            }
            if (result instanceof Statement st) {
                return wrapStatement(st, Statement.class, null);
            }
            return result;
        }

    }

    private @NonNull Statement wrapStatement(Statement statement, @NonNull Class<? extends Statement> iface, @Nullable String sql) {
        return (Statement) Proxy.newProxyInstance(
                iface.getClassLoader(),
                new Class<?>[] { iface },
                new StatementInvocationHandler(statement, sql)
        );
    }

    private final class StatementInvocationHandler implements InvocationHandler {

        private final Statement target;

        @Nullable
        private final String preparedSql;

        private int batchCount;

        @Nullable
        private String firstBatchSql;

        @Nullable
        private Map<Integer, String> capturedParams;

        @Nullable
        private List<String> firstBatchParams;

        private StatementInvocationHandler(Statement target, @Nullable String preparedSql) {
            this.target = target;
            this.preparedSql = preparedSql;
        }

        @Override
        public Object invoke(Object proxy, @NonNull Method method, Object[] args) throws Throwable {
            String name = method.getName();
            switch (name) {
                case "toString":
                    return "TracingStatement[" + target + "]";
                case "hashCode":
                    return System.identityHashCode(proxy);
                case "equals":
                    return (proxy == args[0]);
                case "unwrap":
                    Class<?> iface = (Class<?>) args[0];
                    if (iface.isInstance(proxy)) {
                        return iface.cast(proxy);
                    }
                    if (iface.isInstance(target)) {
                        return iface.cast(target);
                    }
                    return target.unwrap(iface);
                case "isWrapperFor":
                    Class<?> checkIface = (Class<?>) args[0];
                    return (checkIface.isInstance(proxy) || checkIface.isInstance(target) ||
                            target.isWrapperFor(checkIface));
                case "clearParameters":
                    if (capturedParams != null) {
                        capturedParams.clear();
                    }
                    return invokeTarget(target, method, args);
                case "addBatch":
                    if (args == null || args.length == 0) {
                        if (batchCount == 0 && capturedParams != null && !capturedParams.isEmpty() &&
                                SqlTrace.isParamCaptureActive()) {
                            firstBatchParams = snapshotParams();
                        }
                        batchCount++;
                    } else if (args[0] instanceof String batchSql) {
                        if (firstBatchSql == null) {
                            firstBatchSql = batchSql;
                        }
                        batchCount++;
                    }
                    return invokeTarget(target, method, args);
                case "clearBatch":
                    batchCount = 0;
                    firstBatchSql = null;
                    firstBatchParams = null;
                    return invokeTarget(target, method, args);
                case "execute":
                case "executeQuery":
                case "executeUpdate":
                case "executeLargeUpdate":
                case "executeBatch":
                case "executeLargeBatch":
                    return executeAndRecord(method, args, name);
                default:
                    if (name.startsWith("set") && args != null && args.length >= 2 &&
                            args[0] instanceof Integer paramIndex &&
                            (target instanceof PreparedStatement || preparedSql != null)) {
                        recordBindParameter(name, paramIndex, args[1]);
                    }
                    return invokeTarget(target, method, args);
            }
        }

        private void recordBindParameter(@NonNull String methodName, int paramIndex, @Nullable Object value) {
            if (!enabled || !SqlTrace.isParamCaptureActive()) {
                return;
            }
            if (paramIndex < 1 || paramIndex > SqlTrace.getMaxParamsPerStatement()) {
                return;
            }
            if (capturedParams == null) {
                capturedParams = new TreeMap<>();
            }
            String formatted = ("setNull".equals(methodName)
                    ? "NULL"
                    : SqlTrace.formatParameterValue(value, SqlTrace.getMaxParamLength()));
            capturedParams.put(paramIndex, formatted);
        }

        @Nullable
        private List<String> snapshotParams() {
            if (capturedParams == null || capturedParams.isEmpty()) {
                return null;
            }
            int maxIndex = 0;
            for (Integer idx : capturedParams.keySet()) {
                if (idx > maxIndex) {
                    maxIndex = idx;
                }
            }
            if (maxIndex <= 0) {
                return null;
            }
            List<String> list = new ArrayList<>(maxIndex);
            for (int i = 1; i <= maxIndex; i++) {
                String val = capturedParams.get(i);
                list.add(val != null ? val : "?");
            }
            return list;
        }

        private Object executeAndRecord(Method method, Object[] args, String methodName) throws Throwable {
            boolean isBatch = ("executeBatch".equals(methodName) || "executeLargeBatch".equals(methodName));
            int recordedBatchSize = (isBatch ? Math.max(batchCount, 1) : 1);
            String sql = resolveSql(args, isBatch);
            List<String> params = null;
            boolean traceActive = SqlTrace.isActive();
            if (traceActive && SqlTrace.isParamCaptureActive()) {
                params = (isBatch ? firstBatchParams : snapshotParams());
            }
            if (isBatch) {
                batchCount = 0;
                firstBatchSql = null;
                firstBatchParams = null;
            }

            SqlExecutionStatistics stats = TracingDataSource.this.statistics;
            if (!enabled || (!traceActive && stats == null)) {
                return invokeTarget(target, method, args);
            }

            long startNanos = System.nanoTime();
            boolean failed = false;
            String errorMessage = null;
            try {
                return invokeTarget(target, method, args);
            } catch (Throwable e) {
                failed = true;
                if (traceActive) {
                    errorMessage = SqlTrace.formatError(e);
                }
                throw e;
            } finally {
                long elapsedNanos = System.nanoTime() - startNanos;
                SqlCommandType commandType = SqlCommandTypes.infer(sql);
                if (stats != null) {
                    stats.recordSql(commandType, elapsedNanos, failed);
                }
                if (traceActive) {
                    SqlTrace.recordSql(commandType, SqlTrace.currentStatementId(), sql,
                            elapsedNanos, recordedBatchSize, failed, errorMessage, params);
                }
            }
        }

        @Nullable
        private String resolveSql(Object[] args, boolean isBatch) {
            if (!isBatch && args != null && args.length > 0 && args[0] instanceof String s) {
                return s;
            }
            if (preparedSql != null) {
                return preparedSql;
            }
            return (isBatch ? firstBatchSql : null);
        }

    }

    private static Object invokeTarget(Object target, @NonNull Method method, Object[] args) throws Throwable {
        try {
            return method.invoke(target, args);
        } catch (InvocationTargetException e) {
            throw e.getTargetException();
        }
    }

}
