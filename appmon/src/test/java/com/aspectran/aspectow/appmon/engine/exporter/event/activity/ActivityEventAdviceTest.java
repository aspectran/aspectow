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
package com.aspectran.aspectow.appmon.engine.exporter.event.activity;

import com.aspectran.aspectow.appmon.engine.config.AppInfo;
import com.aspectran.aspectow.appmon.engine.config.AppInfoHolder;
import com.aspectran.aspectow.appmon.engine.config.EventInfo;
import com.aspectran.aspectow.appmon.engine.config.ProfilingConfig;
import com.aspectran.aspectow.appmon.engine.config.SqlProfilingConfig;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterManager;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterType;
import com.aspectran.aspectow.appmon.engine.exporter.event.EventExporter;
import com.aspectran.aspectow.appmon.engine.exporter.event.SessionUserExtractor;
import com.aspectran.aspectow.appmon.engine.exporter.event.session.SessionEventReader;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlCommandType;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlTrace;
import com.aspectran.aspectow.appmon.engine.persist.counter.EventCount;
import com.aspectran.utils.apon.Parameters;
import com.aspectran.utils.apon.VariableParameters;
import com.aspectran.core.activity.Activity;
import com.aspectran.core.adapter.DefaultSessionAdapter;
import com.aspectran.core.adapter.SessionAdapter;
import com.aspectran.core.component.session.DefaultSessionManager;
import com.aspectran.core.component.session.SessionAgent;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for {@link ActivityEventAdvice}.
 *
 * <p>Created: 2026-11-24</p>
 */
class ActivityEventAdviceTest {

    private DefaultSessionManager sessionManager;
    private ActivityEventReader activityEventReader;

    @BeforeEach
    void setUp() throws Exception {
        sessionManager = new DefaultSessionManager();
        sessionManager.initialize();

        ExporterManager exporterManager = new ExporterManager(ExporterType.EVENT, null, "testApp");
        EventInfo eventInfo = new EventInfo();
        EventCount eventCount = new EventCount();
        activityEventReader = new ActivityEventReader(exporterManager, eventInfo, eventCount);
    }

    @AfterEach
    void tearDown() throws Exception {
        if (sessionManager != null) {
            sessionManager.destroy();
        }
    }

    private Activity createMockActivity(SessionAdapter sessionAdapter) {
        return (Activity) Proxy.newProxyInstance(
                Activity.class.getClassLoader(),
                new Class<?>[]{Activity.class},
                (proxy, method, args) -> {
                    if ("hasSessionAdapter".equals(method.getName())) {
                        return sessionAdapter != null;
                    }
                    if ("getSessionAdapter".equals(method.getName())) {
                        return sessionAdapter;
                    }
                    if ("hasTranslet".equals(method.getName())) {
                        return false;
                    }
                    if ("getRootCauseOfRaisedException".equals(method.getName())) {
                        return null;
                    }
                    if ("isExceptionHandled".equals(method.getName())) {
                        return false;
                    }
                    return null;
                }
        );
    }

    @Test
    void testStatelessRequestDoesNotCreateSession() {
        SessionAgent agent = new SessionAgent(sessionManager);
        SessionAdapter adapter = new DefaultSessionAdapter(agent);
        Activity activity = createMockActivity(adapter);

        ActivityEventAdvice advice = new ActivityEventAdvice(activityEventReader);
        advice.before(activity);

        // Before advice must not create session
        assertFalse(adapter.isValid());

        String json = advice.after(activity);
        assertNotNull(json);

        // After advice must still not create session for stateless requests
        assertFalse(adapter.isValid());
        assertFalse(json.contains("\"sessionId\""));
    }

    @Test
    void testLazySessionResolution() {
        SessionAgent agent = new SessionAgent(sessionManager);
        SessionAdapter adapter = new DefaultSessionAdapter(agent);
        Activity activity = createMockActivity(adapter);

        ActivityEventAdvice advice = new ActivityEventAdvice(activityEventReader);
        advice.before(activity);

        // Before advice: no session
        assertFalse(adapter.isValid());

        // Simulate application creating a session during action execution
        String createdId = adapter.getId(true);
        assertNotNull(createdId);
        assertTrue(adapter.isValid());

        // After advice: captures the lazily created session ID
        String json = advice.after(activity);
        assertNotNull(json);
        assertTrue(json.contains("\"sessionId\":\"" + createdId + "\""));
    }

    @Test
    void testSessionTerminatedRequestDoesNotProduceClientKey() {
        SessionAgent agent = new SessionAgent(sessionManager);
        SessionAdapter adapter = new DefaultSessionAdapter(agent);
        Activity activity = createMockActivity(adapter);

        // Create an existing session prior to request execution
        String existingSessionId = adapter.getId(true);
        assertNotNull(existingSessionId);

        ActivityEventAdvice advice = new ActivityEventAdvice(activityEventReader);
        advice.before(activity);

        // Simulate signoff / session invalidation during action execution
        agent.invalidate();
        assertFalse(adapter.isValid());

        // After advice: session was terminated, should not generate clientKey
        String json = advice.after(activity);
        assertNotNull(json);
        assertFalse(json.contains("\"sessionId\""));
        assertFalse(json.contains("\"clientKey\""));
    }

    @Test
    void testHandledExceptionDoesNotCountAsError() {
        Activity activity = (Activity) Proxy.newProxyInstance(
                Activity.class.getClassLoader(),
                new Class<?>[]{Activity.class},
                (proxy, method, args) -> {
                    if ("hasSessionAdapter".equals(method.getName())) {
                        return false;
                    }
                    if ("hasTranslet".equals(method.getName())) {
                        return false;
                    }
                    if ("getRootCauseOfRaisedException".equals(method.getName())) {
                        return new RuntimeException("Handled business exception");
                    }
                    if ("isExceptionHandled".equals(method.getName())) {
                        return true;
                    }
                    return null;
                }
        );

        ActivityEventAdvice advice = new ActivityEventAdvice(activityEventReader);
        advice.before(activity);

        String json = advice.after(activity);
        assertNotNull(json);
        assertFalse(json.contains("\"error\":true"));
        assertEquals(0, activityEventReader.getEventCount().getTallying().getAux());
    }

    @Test
    void testSqlProfilingSummaryTraceBroadcastAndReplay() throws Exception {
        List<String> broadcasted = new ArrayList<>();
        ExporterManager exporterManager = new ExporterManager(ExporterType.EVENT, null, "jpetstore") {
            @Override
            public String getNodeId() {
                return "node1";
            }

            @Override
            public void broadcast(String message) {
                broadcasted.add(message);
            }

            @Override
            public boolean containsBean(Class<?> type) {
                return false;
            }
        };

        EventInfo eventInfo = new EventInfo();
        eventInfo.setEventId("activity");
        eventInfo.setTarget("jpetstore");

        SqlProfilingConfig sqlConfig = new SqlProfilingConfig();
        sqlConfig.setEnabled(true);
        sqlConfig.setSlowSqlMillis(50L);
        sqlConfig.setRepeatThreshold(3);
        ProfilingConfig profilingConfig = new ProfilingConfig();
        profilingConfig.setSqlProfilingConfig(sqlConfig);
        eventInfo.setProfilingConfig(profilingConfig);

        AppInfo appInfo = new AppInfo();
        appInfo.setAppId("jpetstore");
        appInfo.setEventInfoList(List.of(eventInfo));
        new AppInfoHolder("node1", "g1", List.of(appInfo));

        ActivityEventReader reader = new ActivityEventReader(exporterManager, eventInfo, new EventCount());
        reader.init();
        EventExporter exporter = new EventExporter(exporterManager, eventInfo, reader);
        exporterManager.addExporter(exporter);

        Activity activity = createMockActivity(null);
        ActivityEventAdvice advice = new ActivityEventAdvice(reader);
        advice.before(activity);
        assertTrue(SqlTrace.isActive());

        SqlTrace.recordSql(SqlCommandType.SELECT, "ProductMapper.find",
                "select * from product where id = 10", TimeUnit.MILLISECONDS.toNanos(80), 1, false);

        String activityJson = advice.after(activity);
        assertFalse(SqlTrace.isActive());
        assertNotNull(activityJson);
        assertTrue(activityJson.contains("\"sql\":{"));
        assertTrue(activityJson.contains("\"slow\":1"));
        assertTrue(activityJson.contains("\"flags\":[\"slow-sql\"]"));

        assertEquals(1, broadcasted.size());
        assertTrue(broadcasted.get(0).startsWith("node1:jpetstore:event/trace:activity:"));
        assertTrue(broadcasted.get(0).contains("select * from product where id = ?"));

        List<String> replayed = new ArrayList<>();
        exporter.read(replayed, null);
        assertEquals(2, replayed.size());
        assertTrue(replayed.get(0).startsWith("node1:jpetstore:event:activity:"));
        assertTrue(replayed.get(1).startsWith("node1:jpetstore:event/trace:activity:"));
    }

    @Test
    void testSqlTraceIncludesNonIntrusiveUsernameWithoutCreatingStatelessSession() throws Exception {
        List<String> broadcasted = new ArrayList<>();
        ExporterManager exporterManager = new ExporterManager(ExporterType.EVENT, null, "jpetstore") {
            @Override
            public String getNodeId() {
                return "node1";
            }

            @Override
            public void broadcast(String message) {
                broadcasted.add(message);
            }

            @Override
            public boolean containsBean(Class<?> type) {
                return false;
            }
        };

        EventInfo sessionEventInfo = new EventInfo();
        sessionEventInfo.setEventId("session");
        sessionEventInfo.setTarget("tow.server/jpetstore");
        Parameters sessionParams = new VariableParameters();
        sessionParams.putValue(SessionEventReader.PARAMETER_USERNAME_ATTRIBUTE, "user.username");
        sessionEventInfo.setParameters(sessionParams);
        exporterManager.setUserExtractor(
                SessionUserExtractor.create(exporterManager, sessionEventInfo, "jpetstore"));

        EventInfo activityEventInfo = new EventInfo();
        activityEventInfo.setEventId("activity");
        activityEventInfo.setTarget("jpetstore");
        SqlProfilingConfig sqlConfig = new SqlProfilingConfig();
        sqlConfig.setEnabled(true);
        sqlConfig.setSlowSqlMillis(20L);
        ProfilingConfig profilingConfig = new ProfilingConfig();
        profilingConfig.setSqlProfilingConfig(sqlConfig);
        activityEventInfo.setProfilingConfig(profilingConfig);

        ActivityEventReader reader = new ActivityEventReader(exporterManager, activityEventInfo, new EventCount());
        reader.init();
        EventExporter exporter = new EventExporter(exporterManager, activityEventInfo, reader);
        exporterManager.addExporter(exporter);

        // 1. Authenticated session includes extracted username on abnormal SQL trace
        SessionAdapter authAdapter = new DefaultSessionAdapter(new SessionAgent(sessionManager));
        authAdapter.setAttribute("user", new TestUser("j2ee"));
        Activity authActivity = createMockActivity(authAdapter);

        ActivityEventAdvice authAdvice = new ActivityEventAdvice(reader);
        authAdvice.before(authActivity);
        SqlTrace.recordSql(SqlCommandType.SELECT, "AccountMapper.getAccount",
                "select * from account where userid = ?", TimeUnit.MILLISECONDS.toNanos(50), 1, false);
        String activityJson = authAdvice.after(authActivity);
        assertFalse(activityJson.contains("\"username\""));

        assertEquals(1, broadcasted.size());
        assertTrue(broadcasted.get(0).contains("\"username\":\"j2ee\""));

        // 2. Stateless request emits trace without username and without creating session
        SessionAdapter anonAdapter = new DefaultSessionAdapter(new SessionAgent(sessionManager));
        Activity anonActivity = createMockActivity(anonAdapter);
        ActivityEventAdvice anonAdvice = new ActivityEventAdvice(reader);
        anonAdvice.before(anonActivity);
        SqlTrace.recordSql(SqlCommandType.SELECT, "ProductMapper.list",
                "select * from product", TimeUnit.MILLISECONDS.toNanos(50), 1, false);
        anonAdvice.after(anonActivity);

        assertFalse(anonAdapter.isValid());
        assertEquals(2, broadcasted.size());
        assertFalse(broadcasted.get(1).contains("\"username\""));
    }

    public static class TestUser {
        private final String username;

        TestUser(String username) {
            this.username = username;
        }

        public String getUsername() {
            return username;
        }
    }

}
