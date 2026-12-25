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
package com.aspectran.aspectow.appmon.engine.config;

import com.aspectran.utils.apon.DefaultParameters;
import com.aspectran.utils.apon.ParameterKey;

/**
 * Container configuration for event profiling options (such as SQL profiling).
 */
public class ProfilingConfig extends DefaultParameters {

    private static final ParameterKey sql;

    private static final ParameterKey[] parameterKeys;

    static {
        sql = new ParameterKey("sql", SqlProfilingConfig.class);

        parameterKeys = new ParameterKey[] {
                sql
        };
    }

    /**
     * Instantiates a new {@code ProfilingConfig}.
     */
    public ProfilingConfig() {
        super(parameterKeys);
    }

    /**
     * Returns whether SQL profiling options are configured.
     * @return {@code true} if {@code sql} configuration is present
     */
    public boolean hasSqlProfilingConfig() {
        return hasValue(sql);
    }

    /**
     * Returns the SQL profiling configuration.
     * @return the {@link SqlProfilingConfig}, or {@code null}
     */
    public SqlProfilingConfig getSqlProfilingConfig() {
        return getParameters(sql);
    }

    /**
     * Sets the SQL profiling configuration.
     * @param sqlProfilingConfig the {@link SqlProfilingConfig}
     */
    public void setSqlProfilingConfig(SqlProfilingConfig sqlProfilingConfig) {
        putValue(sql, sqlProfilingConfig);
    }

}
