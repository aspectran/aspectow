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
package com.aspectran.aspectow.console.common.db;

import com.aspectran.aspectow.appmon.engine.persist.db.mapper.EventCountMapper;
import com.aspectran.aspectow.appmon.engine.support.jdbc.TracingDataSource;
import com.aspectran.aspectow.appmon.engine.support.mybatis.AppMonMyBatisInterceptor;
import com.aspectran.aspectow.console.build.audit.BuildHistoryMapper;
import com.aspectran.aspectow.console.common.db.mapper.AccountMapper;
import com.aspectran.aspectow.console.common.db.mapper.NotificationMapper;
import com.aspectran.aspectow.console.common.db.mapper.SystemSettingMapper;
import com.aspectran.aspectow.console.common.db.mapper.VaultMapper;
import com.aspectran.core.context.ActivityContext;
import com.aspectran.core.context.builder.HybridActivityContextBuilder;
import org.apache.ibatis.datasource.pooled.PooledDataSource;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.ExecutorType;
import org.apache.ibatis.session.LocalCacheScope;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.type.JdbcType;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Verifies that Console's integrated {@code db.xml} configures {@link PooledDataSource}
 * and {@link SqlSessionFactory} properly without an external {@code mybatis-config.xml}.
 */
class ConsoleDbConfigTest {

    private static final String H2_PATH_PROP = "aspectow.console.config.db.h2.path";

    @Test
    void testConsoleDbXmlBootstrapsSqlSessionFactory(@TempDir Path tempDir) throws Exception {
        String dbPath = tempDir.resolve("aspectow-console-test").toAbsolutePath().toString();
        String prevProp = System.getProperty(H2_PATH_PROP);
        System.setProperty(H2_PATH_PROP, dbPath);

        HybridActivityContextBuilder builder = new HybridActivityContextBuilder();
        try {
            builder.setBasePath(tempDir.toAbsolutePath().toString());
            builder.setBaseProfiles("h2");
            ActivityContext context = builder.build("classpath:com/aspectran/aspectow/console/config/rules/db.xml");

            PooledDataSource dataSource = context.getBeanRegistry().getBean("consoleDataSource");
            assertNotNull(dataSource);
            assertEquals("org.h2.Driver", dataSource.getDriver());
            assertTrue(dataSource.isPoolPingEnabled());
            assertEquals("select 1", dataSource.getPoolPingQuery());
            assertEquals(1000, dataSource.getPoolPingConnectionsNotUsedFor());

            SqlSessionFactory sqlSessionFactory = context.getBeanRegistry().getBean("consoleSqlSessionFactory");
            assertNotNull(sqlSessionFactory);

            Configuration config = sqlSessionFactory.getConfiguration();
            assertEquals("h2", config.getDatabaseId());
            assertFalse(config.isCacheEnabled());
            assertEquals(LocalCacheScope.STATEMENT, config.getLocalCacheScope());
            assertFalse(config.isLazyLoadingEnabled());
            assertTrue(config.isUseColumnLabel());
            assertFalse(config.isUseGeneratedKeys());
            assertEquals(ExecutorType.SIMPLE, config.getDefaultExecutorType());
            assertEquals(25000, config.getDefaultStatementTimeout());
            assertTrue(config.isMapUnderscoreToCamelCase());
            assertEquals(JdbcType.VARCHAR, config.getJdbcTypeForNull());

            assertTrue(config.hasMapper(EventCountMapper.class));
            assertTrue(config.hasMapper(AccountMapper.class));
            assertTrue(config.hasMapper(VaultMapper.class));
            assertTrue(config.hasMapper(BuildHistoryMapper.class));
            assertTrue(config.hasMapper(NotificationMapper.class));
            assertTrue(config.hasMapper(SystemSettingMapper.class));
            assertFalse(config.getInterceptors().stream()
                    .anyMatch(AppMonMyBatisInterceptor.class::isInstance));

            try (SqlSession session = sqlSessionFactory.openSession()) {
                AccountMapper accountMapper = session.getMapper(AccountMapper.class);
                assertNotNull(accountMapper.getUserByUsername("admin"));
            }
        } finally {
            builder.destroy();
            if (prevProp != null) {
                System.setProperty(H2_PATH_PROP, prevProp);
            } else {
                System.clearProperty(H2_PATH_PROP);
            }
        }
    }

    @Test
    void testConsoleDbXmlWithSqlProfilingProfile(@TempDir Path tempDir) throws Exception {
        String dbPath = tempDir.resolve("aspectow-console-profiling-test").toAbsolutePath().toString();
        String prevProp = System.getProperty(H2_PATH_PROP);
        System.setProperty(H2_PATH_PROP, dbPath);

        HybridActivityContextBuilder builder = new HybridActivityContextBuilder();
        try {
            builder.setBasePath(tempDir.toAbsolutePath().toString());
            builder.setBaseProfiles("h2", "console.sql-profiling");
            ActivityContext context = builder.build("classpath:com/aspectran/aspectow/console/config/rules/db.xml");

            TracingDataSource tracingDataSource = context.getBeanRegistry().getBean("consoleDataSource");
            assertNotNull(tracingDataSource);
            assertTrue(tracingDataSource.isStatisticsEnabled());
            assertEquals("console", tracingDataSource.getStatisticsName());
            assertEquals(200L, tracingDataSource.getSlowThresholdMillis());
            assertNotNull(tracingDataSource.getStatistics());
            assertTrue(tracingDataSource.getTargetDataSource() instanceof PooledDataSource);

            SqlSessionFactory sqlSessionFactory = context.getBeanRegistry().getBean("consoleSqlSessionFactory");
            assertNotNull(sqlSessionFactory);
            assertTrue(sqlSessionFactory.getConfiguration().getInterceptors().stream()
                    .anyMatch(AppMonMyBatisInterceptor.class::isInstance));

            try (SqlSession session = sqlSessionFactory.openSession()) {
                AccountMapper accountMapper = session.getMapper(AccountMapper.class);
                assertNotNull(accountMapper.getUserByUsername("admin"));
            }
            assertTrue(tracingDataSource.getStatistics().snapshot().executions() >= 1L);
        } finally {
            builder.destroy();
            if (prevProp != null) {
                System.setProperty(H2_PATH_PROP, prevProp);
            } else {
                System.clearProperty(H2_PATH_PROP);
            }
        }
    }

}
