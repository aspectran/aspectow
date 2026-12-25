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
package com.aspectran.aspectow.appmon.engine.support.mybatis;

import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlCommandType;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlTrace;
import com.aspectran.aspectow.appmon.engine.support.jdbc.TracingDataSource;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.h2.jdbcx.JdbcDataSource;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

/**
 * Test case for {@link AppMonMyBatisInterceptor}.
 */
class AppMonMyBatisInterceptorTest {

    public interface SampleMapper {
        @Select("SELECT 1")
        int ping();
    }

    @Test
    void testTagsStatementIdWhenSqlTraceActive() throws Exception {
        JdbcDataSource h2 = new JdbcDataSource();
        h2.setURL("jdbc:h2:mem:mybatis_interceptor_test;DB_CLOSE_DELAY=-1");
        h2.setUser("sa");
        h2.setPassword("");

        TracingDataSource tracingDs = new TracingDataSource(h2);
        tracingDs.initialize();

        Configuration config = new Configuration(
                new Environment("test", new JdbcTransactionFactory(), tracingDs));
        config.addInterceptor(new AppMonMyBatisInterceptor());
        config.addMapper(SampleMapper.class);
        SqlSessionFactory factory = new SqlSessionFactoryBuilder().build(config);

        List<String> capturedIds = new ArrayList<>();
        List<SqlCommandType> capturedTypes = new ArrayList<>();

        try (SqlTrace.Binding ignored = SqlTrace.bind((type, statementId, sql, nanos, batch, failed) -> {
            capturedTypes.add(type);
            capturedIds.add(statementId);
        })) {
            try (SqlSession session = factory.openSession()) {
                SampleMapper mapper = session.getMapper(SampleMapper.class);
                assertEquals(1, mapper.ping());
            }
        }

        assertNull(SqlTrace.currentStatementId());
        assertEquals(1, capturedIds.size());
        assertEquals(SampleMapper.class.getName() + ".ping", capturedIds.get(0));
        assertEquals(SqlCommandType.SELECT, capturedTypes.get(0));

        // Fast path when inactive should execute cleanly without pushing statement IDs
        try (SqlSession session = factory.openSession()) {
            assertEquals(1, session.getMapper(SampleMapper.class).ping());
        }
        assertNull(SqlTrace.currentStatementId());

        tracingDs.destroy();
    }

}
