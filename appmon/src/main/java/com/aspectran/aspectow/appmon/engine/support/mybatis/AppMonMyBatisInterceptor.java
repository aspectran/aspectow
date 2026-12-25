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

import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlTrace;
import org.apache.ibatis.cache.CacheKey;
import org.apache.ibatis.executor.Executor;
import org.apache.ibatis.mapping.BoundSql;
import org.apache.ibatis.mapping.MappedStatement;
import org.apache.ibatis.plugin.Interceptor;
import org.apache.ibatis.plugin.Intercepts;
import org.apache.ibatis.plugin.Invocation;
import org.apache.ibatis.plugin.Signature;
import org.apache.ibatis.session.ResultHandler;
import org.apache.ibatis.session.RowBounds;

/**
 * Lightweight MyBatis {@link Interceptor} that pushes the current {@link MappedStatement} ID
 * onto {@link SqlTrace} while an active SQL profiling scope is bound on the thread,
 * enabling JDBC-level measurements from {@code TracingDataSource} to be tagged with
 * their logical MyBatis statement identifier.
 */
@Intercepts({
        @Signature(type = Executor.class, method = "update",
                args = { MappedStatement.class, Object.class }),
        @Signature(type = Executor.class, method = "query",
                args = { MappedStatement.class, Object.class, RowBounds.class, ResultHandler.class }),
        @Signature(type = Executor.class, method = "query",
                args = { MappedStatement.class, Object.class, RowBounds.class, ResultHandler.class, CacheKey.class, BoundSql.class }),
        @Signature(type = Executor.class, method = "queryCursor",
                args = { MappedStatement.class, Object.class, RowBounds.class })
})
public class AppMonMyBatisInterceptor implements Interceptor {

    @Override
    public Object intercept(Invocation invocation) throws Throwable {
        if (!SqlTrace.isActive()) {
            return invocation.proceed();
        }
        Object[] args = invocation.getArgs();
        MappedStatement ms = (args != null && args.length > 0 && args[0] instanceof MappedStatement ?
                (MappedStatement) args[0] : null);
        SqlTrace.enterStatement(ms != null ? ms.getId() : null);
        try {
            return invocation.proceed();
        } finally {
            SqlTrace.exitStatement();
        }
    }

}
