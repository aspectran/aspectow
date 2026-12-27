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
package com.aspectran.aspectow.appmon.engine.persist.db;

import com.aspectran.aspectow.appmon.engine.persist.db.mapper.EventCountMapper;
import com.aspectran.core.context.ActivityContext;
import com.aspectran.core.context.builder.HybridActivityContextBuilder;
import com.aspectran.mybatis.tx.SqlSessionTransactionTemplate;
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
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Verifies that AppMon's {@code db.xml} and {@code mybatis-config.xml} configure
 * {@link SqlSessionFactory} and {@link SqlSessionTransactionTemplate} properly.
 */
class AppMonDbConfigTest {

    private static final String H2_PATH_PROP = "aspectow.appmon.config.db.h2.path";

    @Test
    void testAppMonDbXmlBootstrapsSqlSessionFactory(@TempDir Path tempDir) throws Exception {
        String dbPath = tempDir.resolve("aspectow-appmon-test").toAbsolutePath().toString();
        String prevProp = System.getProperty(H2_PATH_PROP);
        System.setProperty(H2_PATH_PROP, dbPath);

        HybridActivityContextBuilder builder = new HybridActivityContextBuilder();
        try {
            builder.setBasePath(tempDir.toAbsolutePath().toString());
            builder.setBaseProfiles("h2");
            ActivityContext context = builder.build("classpath:com/aspectran/aspectow/appmon/config/rules/db.xml");

            SqlSessionFactory sqlSessionFactory = context.getBeanRegistry().getBean("appmonSqlSessionFactory");
            assertNotNull(sqlSessionFactory);

            Configuration config = sqlSessionFactory.getConfiguration();
            assertNotNull(config.getEnvironment());
            assertTrue(config.getEnvironment().getDataSource() instanceof PooledDataSource dataSource
                    && "org.h2.Driver".equals(dataSource.getDriver()));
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

            SqlSessionTransactionTemplate txTemplate = context.getBeanRegistry().getBean("sqlSessionTransactionTemplate");
            assertNotNull(txTemplate);

            try (SqlSession session = sqlSessionFactory.openSession()) {
                EventCountMapper eventCountMapper = session.getMapper(EventCountMapper.class);
                assertNull(eventCountMapper.getLastEventCount("node1", "app1", "event1"));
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

}
