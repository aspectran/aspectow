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
package com.aspectran.aspectow.console.framework;

import com.aspectran.aspectow.console.auth.UserInfo;
import com.aspectran.core.activity.Translet;
import com.aspectran.core.adapter.SessionAdapter;
import com.aspectran.core.component.bean.annotation.Component;
import com.aspectran.core.component.bean.annotation.Request;
import com.aspectran.core.context.logging.LoggingContextManager;
import com.aspectran.core.context.logging.LoggingContextManagerSupport;
import com.aspectran.web.activity.response.RestResponse;
import com.aspectran.web.support.http.HttpStatus;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test cases for {@link LoggingActivity}.
 *
 * <p>Created: 2026-12-29</p>
 */
class LoggingActivityTest {

    private static final String TEST_LOGGER = "com.aspectran.aspectow.console.logging.SampleLogger";

    @AfterEach
    void tearDown() {
        LoggingContextManager manager = LoggingContextManagerSupport.find(getClass().getClassLoader());
        if (manager != null) {
            manager.setLoggerLevel(TEST_LOGGER, null);
            manager.resetGroupLoggerLevels(null);
        }
    }

    @Test
    void testDemoAndViewerAreForbiddenOnMutations() {
        LoggingActivity activity = new LoggingActivity(Optional.empty(), Optional.empty(), Optional.empty());

        Translet demoTranslet = createTransletWithRole("demo", "DEMO");
        RestResponse levelRes = activity.setLevel(null, null, "node", TEST_LOGGER, "DEBUG", demoTranslet);
        assertEquals(HttpStatus.FORBIDDEN.value(), levelRes.getStatus());

        RestResponse levelResetRes = activity.resetLevel(null, null, "node", TEST_LOGGER, demoTranslet);
        assertEquals(HttpStatus.FORBIDDEN.value(), levelResetRes.getStatus());

        RestResponse groupRes = activity.setGroupLevel(null, null, "node", "jpetstore", TEST_LOGGER, "TRACE", demoTranslet);
        assertEquals(HttpStatus.FORBIDDEN.value(), groupRes.getStatus());

        RestResponse resetRes = activity.resetGroup(null, null, "node", "jpetstore", demoTranslet);
        assertEquals(HttpStatus.FORBIDDEN.value(), resetRes.getStatus());

        Translet viewerTranslet = createTransletWithRole("viewer", "VIEWER");
        assertEquals(HttpStatus.FORBIDDEN.value(),
                activity.setLevel(null, null, "node", TEST_LOGGER, "DEBUG", viewerTranslet).getStatus());
    }

    @Test
    @SuppressWarnings("unchecked")
    void testAdminCanInspectAndMutateLocalLoggingState() {
        LoggingActivity activity = new LoggingActivity(Optional.empty(), Optional.empty(), Optional.empty());
        Translet adminTranslet = createTransletWithRole("admin", "ADMIN");

        RestResponse setRes = activity.setLevel(null, null, "node", TEST_LOGGER, "DEBUG", adminTranslet);
        assertEquals(HttpStatus.OK.value(), setRes.getStatus());

        RestResponse resetLevelRes = activity.resetLevel(null, null, "node", TEST_LOGGER, adminTranslet);
        assertEquals(HttpStatus.OK.value(), resetLevelRes.getStatus());

        setRes = activity.setLevel(null, null, "node", TEST_LOGGER, "DEBUG", adminTranslet);
        assertEquals(HttpStatus.OK.value(), setRes.getStatus());

        RestResponse dataRes = activity.data(null, null, "SampleLogger", true);
        assertEquals(HttpStatus.OK.value(), dataRes.getStatus());
        Map<String, Object> data = (Map<String, Object>)dataRes.getData();
        assertNotNull(data.get("status"));
        assertTrue(data.get("loggers").toString().contains(TEST_LOGGER));

        RestResponse groupSetRes = activity.setGroupLevel(
                null, null, "node", "petclinic", TEST_LOGGER, "TRACE", adminTranslet);
        assertEquals(HttpStatus.OK.value(), groupSetRes.getStatus());

        RestResponse groupResetRes = activity.resetGroup(null, null, "node", "petclinic", adminTranslet);
        assertEquals(HttpStatus.OK.value(), groupResetRes.getStatus());
    }

    @Test
    void testClusterScopeIsRejected() {
        LoggingActivity activity = new LoggingActivity(Optional.empty(), Optional.empty(), Optional.empty());
        Translet adminTranslet = createTransletWithRole("admin", "ADMIN");

        RestResponse levelRes = activity.setLevel(null, null, "cluster", TEST_LOGGER, "DEBUG", adminTranslet);
        assertEquals(HttpStatus.BAD_REQUEST.value(), levelRes.getStatus());

        RestResponse groupRes = activity.setGroupLevel(null, null, "cluster", "jpetstore", TEST_LOGGER, "TRACE", adminTranslet);
        assertEquals(HttpStatus.BAD_REQUEST.value(), groupRes.getStatus());
    }

    @Test
    void testIndexMappingSupportsTrailingSlash() throws NoSuchMethodException {
        Component component = LoggingActivity.class.getAnnotation(Component.class);
        assertNotNull(component);
        assertEquals("/framework/logging", component.value());

        Request indexRequest = LoggingActivity.class
                .getMethod("index", String.class, String.class, Translet.class)
                .getAnnotation(Request.class);
        assertNotNull(indexRequest);
        assertEquals("/", indexRequest.value());
    }

    private Translet createTransletWithRole(String username, String role) {
        UserInfo userInfo = new UserInfo();
        userInfo.setUsername(username);
        userInfo.setRoles(Set.of(role));

        SessionAdapter sessionAdapter = (SessionAdapter)Proxy.newProxyInstance(
                SessionAdapter.class.getClassLoader(),
                new Class<?>[] { SessionAdapter.class },
                (proxy, method, args) -> {
                    if ("getAttribute".equals(method.getName()) && args != null && args.length == 1 &&
                            UserInfo.USERINFO_KEY.equals(args[0])) {
                        return userInfo;
                    }
                    return null;
                });

        return (Translet)Proxy.newProxyInstance(
                Translet.class.getClassLoader(),
                new Class<?>[] { Translet.class },
                (proxy, method, args) -> {
                    if ("getSessionAdapter".equals(method.getName())) {
                        return sessionAdapter;
                    }
                    return null;
                });
    }

}
