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

import com.aspectran.core.context.rule.params.PointcutParameters;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for {@link EventInfo}, {@link ProfilingConfig}, and {@link SqlProfilingConfig}.
 */
class EventInfoTest {

    @Test
    void testDedicatedPointcutAndProfilingKeys() throws Exception {
        String apon = """
                id: activity
                target: jpetstore
                pointcut: {
                    +: /**
                    -: /assets/**
                }
                profiling: {
                    sql: {
                        enabled: true
                        slowActivityMillis: 500
                        repeatThreshold: 5
                        traceBufferSize: 150
                    }
                }
                """;
        EventInfo eventInfo = new EventInfo();
        eventInfo.readFrom(apon);

        PointcutParameters pointcut = eventInfo.resolvePointcutParameters();
        assertNotNull(pointcut);
        assertEquals(1, pointcut.getStringList(PointcutParameters.plus).size());
        assertEquals("/**", pointcut.getStringList(PointcutParameters.plus).get(0));
        assertEquals("/assets/**", pointcut.getStringList(PointcutParameters.minus).get(0));

        assertTrue(eventInfo.hasProfilingConfig());
        SqlProfilingConfig sqlConfig = eventInfo.getProfilingConfig().getSqlProfilingConfig();
        assertNotNull(sqlConfig);
        assertTrue(sqlConfig.isEnabled());
        assertEquals(500L, sqlConfig.getSlowActivityMillis());
        assertEquals(5, sqlConfig.getRepeatThreshold());
        assertEquals(150, sqlConfig.getTraceBufferSize());
    }

    @Test
    void testLegacyParametersPointcutFallbackWithMixedParameters() throws Exception {
        String apon = """
                id: activity
                target: console
                parameters: {
                    customOption: value
                    +: /**
                    -: /nodes/**/ping
                }
                """;
        EventInfo eventInfo = new EventInfo();
        eventInfo.readFrom(apon);

        PointcutParameters pointcut = eventInfo.resolvePointcutParameters();
        assertNotNull(pointcut);
        assertEquals("/**", pointcut.getStringList(PointcutParameters.plus).get(0));
        assertEquals("/nodes/**/ping", pointcut.getStringList(PointcutParameters.minus).get(0));
    }

    @Test
    void testNonPointcutParametersReturnsNullPointcut() throws Exception {
        String apon = """
                id: session
                target: tow.server/console
                parameters: {
                    usernameAttribute: USER_INFO.username
                }
                """;
        EventInfo eventInfo = new EventInfo();
        eventInfo.readFrom(apon);
        assertNull(eventInfo.resolvePointcutParameters());
    }

    @Test
    void testSqlProfilingConfigClamping() {
        SqlProfilingConfig config = new SqlProfilingConfig();
        config.setSlowActivityMillis(-10);
        config.setRepeatThreshold(1);
        config.setMaxSqlLength(10);
        config.setMaxStatementGroups(9999);
        config.setTraceBufferSize(50);
        config.setReplayTraces(500);

        config.validateAndNormalize();

        assertEquals(SqlProfilingConfig.DEFAULT_SLOW_ACTIVITY_MILLIS, config.getSlowActivityMillis());
        assertEquals(SqlProfilingConfig.DEFAULT_REPEAT_THRESHOLD, config.getRepeatThreshold());
        assertEquals(64, config.getMaxSqlLength());
        assertEquals(500, config.getMaxStatementGroups());
        assertEquals(50, config.getReplayTraces());
    }

}
