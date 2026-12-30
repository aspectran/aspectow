/*
 * Copyright (c) 2026-present The Aspectran Project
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
package com.aspectran.aspectow.node.management.logging;

import com.aspectran.core.context.logging.LoggingContextManager;
import com.aspectran.core.context.logging.LoggingContextManagerSupport;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test cases for {@link LoggingControlService}.
 *
 * <p>Created: 2026-12-29</p>
 */
class LoggingControlServiceTest {

    private static final String TEST_LOGGER = "com.aspectran.aspectow.node.logging.SampleLogger";

    @AfterEach
    void tearDown() {
        LoggingContextManager manager = LoggingContextManagerSupport.find(getClass().getClassLoader());
        if (manager != null) {
            manager.setLoggerLevel(TEST_LOGGER, null);
            manager.resetGroupLoggerLevels(null);
        }
    }

    @Test
    @SuppressWarnings("unchecked")
    void testInspectAndDynamicLevelAndGroupControl() {
        LoggingControlService service = new LoggingControlService();

        Map<String, Object> setResult = service.setLoggerLevel(TEST_LOGGER, "DEBUG");
        assertEquals(Boolean.TRUE, setResult.get("updated"));
        Map<String, Object> loggerMap = (Map<String, Object>)setResult.get("logger");
        assertNotNull(loggerMap);
        assertEquals("DEBUG", loggerMap.get("configuredLevel"));

        Map<String, Object> inspected = service.inspectData("SampleLogger", true);
        assertNotNull(inspected.get("status"));
        List<Map<String, Object>> loggers = (List<Map<String, Object>>)inspected.get("loggers");
        assertEquals(1, loggers.size());
        assertEquals(TEST_LOGGER, loggers.get(0).get("name"));

        Map<String, Object> groupSet = service.setGroupLoggerLevel("jpetstore", TEST_LOGGER, "TRACE");
        assertEquals(Boolean.TRUE, groupSet.get("updated"));
        Map<String, Object> status = (Map<String, Object>)groupSet.get("status");
        Map<String, Map<String, String>> groupOverrides =
                (Map<String, Map<String, String>>)status.get("groupOverrides");
        assertEquals("TRACE", groupOverrides.get("jpetstore").get(TEST_LOGGER));

        Map<String, Object> resetGroup = service.resetGroupLoggerLevels("jpetstore");
        assertEquals(Boolean.TRUE, resetGroup.get("cleared"));

        Map<String, Object> resetLogger = service.resetLoggerLevel(TEST_LOGGER);
        assertEquals(Boolean.TRUE, resetLogger.get("updated"));
        Map<String, Object> resetInfo = (Map<String, Object>)resetLogger.get("logger");
        assertNull(resetInfo.get("configuredLevel"));
        assertNull(resetInfo.get("initialLevel"));
        assertTrue(((Map<?, ?>)resetLogger.get("status")).containsKey("engineMode"));

        // ROOT logger has an initial level and can be reset back to it
        Map<String, Object> rootBefore = service.inspectData("ROOT", true);
        List<Map<String, Object>> rootList = (List<Map<String, Object>>)rootBefore.get("loggers");
        String initialRootLevel = (String)rootList.stream()
                .filter(m -> "ROOT".equals(m.get("name")))
                .findFirst()
                .orElseThrow()
                .get("initialLevel");
        assertNotNull(initialRootLevel);
        service.setLoggerLevel("ROOT", "TRACE");
        Map<String, Object> rootReset = service.resetLoggerLevel("ROOT");
        assertEquals(Boolean.TRUE, rootReset.get("updated"));
        Map<String, Object> rootResetInfo = (Map<String, Object>)rootReset.get("logger");
        assertEquals(initialRootLevel, rootResetInfo.get("configuredLevel"));
    }

}
