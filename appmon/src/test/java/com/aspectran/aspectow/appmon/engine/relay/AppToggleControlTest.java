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
package com.aspectran.aspectow.appmon.engine.relay;

import com.aspectran.aspectow.appmon.engine.config.AppInfo;
import com.aspectran.aspectow.appmon.engine.config.EventInfo;
import com.aspectran.aspectow.appmon.engine.config.LogInfo;
import com.aspectran.aspectow.appmon.engine.config.ProfilingConfig;
import com.aspectran.aspectow.appmon.engine.config.SqlProfilingConfig;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterManager;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterType;
import com.aspectran.aspectow.appmon.engine.exporter.event.EventExporter;
import com.aspectran.aspectow.appmon.engine.exporter.event.activity.ActivityEventReader;
import com.aspectran.aspectow.appmon.engine.exporter.log.LogExporter;
import com.aspectran.aspectow.appmon.engine.manager.AppMonManager;
import com.aspectran.aspectow.appmon.engine.persist.counter.EventCount;
import com.aspectran.aspectow.node.config.ClusterConfig;
import com.aspectran.aspectow.node.config.GroupInfoHolder;
import com.aspectran.aspectow.node.config.NodeInfoHolder;
import com.aspectran.aspectow.node.manager.NodeManager;
import com.aspectran.core.context.ActivityContext;
import org.jspecify.annotations.NonNull;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for runtime per-app SQL profiling and log streaming toggles across
 * {@link LogExporter}, {@link ExporterManager}, {@link ActivityEventReader},
 * {@link MessageRelayManager}, and {@link AppMonManager}.
 */
class AppToggleControlTest {

    @TempDir
    Path tempDir;

    private AppMonManager createAppMonManager() {
        ActivityContext mockContext = (ActivityContext) Proxy.newProxyInstance(
                ActivityContext.class.getClassLoader(),
                new Class<?>[] { ActivityContext.class },
                (proxy, method, args) -> method.getReturnType() == boolean.class ? false : null
        );
        NodeManager nodeManager = new NodeManager(
                "node1", "group1", new ClusterConfig(), new NodeInfoHolder(), new GroupInfoHolder());
        return new AppMonManager(nodeManager, null, null, 0) {
            @Override
            @NonNull
            public ActivityContext getActivityContext() {
                return mockContext;
            }
        };
    }

    @Test
    void testLogExporterAndActivityReaderRuntimeToggling() throws Exception {
        AppMonManager appMonManager = createAppMonManager();
        MessageRelayManager relayManager = appMonManager.getMessageRelayManager();

        List<String> relayedMessages = new ArrayList<>();
        String sessionId = "s1";
        RelaySession session = new RelaySession() {
            private String[] apps = new String[] { "petclinic" };
            private String subscribedNodeId;
            private String focusedAppId;

            @Override public String getId() { return sessionId; }
            @Override public String getTimeZone() { return "Asia/Seoul"; }
            @Override public String getSubscribedNodeId() { return subscribedNodeId; }
            @Override public void setSubscribedNodeId(String nodeId) { this.subscribedNodeId = nodeId; }
            @Override public String[] getSubscribedApps() { return apps; }
            @Override public void setSubscribedApps(String[] appIds) { this.apps = appIds; }
            @Override public void removeSubscribedApps() { this.apps = null; }
            @Override public String getFocusedAppId() { return focusedAppId; }
            @Override public void setFocusedAppId(String appId) { this.focusedAppId = appId; }
            @Override public boolean isValid() { return true; }
        };
        MessageRelayer mockRelayer = new MessageRelayer() {
            @Override public RelaySession findRelaySession(String id) { return sessionId.equals(id) ? session : null; }
            @Override public void relay(String message) { relayedMessages.add(message); }
            @Override public void relay(RelaySession s, String message) { relayedMessages.add(message); }
        };
        relayManager.registerSession(sessionId, mockRelayer);

        Path logFile = tempDir.resolve("petclinic.log");
        Files.writeString(logFile, "line1\nline2\n", StandardCharsets.UTF_8);

        LogInfo logInfo = new LogInfo();
        logInfo.setLogId("app");
        logInfo.setFile(logFile.toString());
        logInfo.setLastLines(10);
        logInfo.setEnabled(false);

        ExporterManager logManager = new ExporterManager(ExporterType.LOG, appMonManager, "petclinic");
        LogExporter logExporter = new LogExporter(logManager, logInfo, logFile.toFile());
        logManager.addExporter(logExporter);
        relayManager.addExporterManager(logManager);

        EventInfo eventInfo = new EventInfo();
        eventInfo.setEventId("activity");
        eventInfo.setTarget("petclinic");
        ProfilingConfig profilingConfig = new ProfilingConfig();
        SqlProfilingConfig sqlConfig = new SqlProfilingConfig();
        sqlConfig.setEnabled(false);
        profilingConfig.setSqlProfilingConfig(sqlConfig);
        eventInfo.setProfilingConfig(profilingConfig);

        ExporterManager eventManager = new ExporterManager(ExporterType.EVENT, appMonManager, "petclinic") {
            @Override
            public boolean containsBean(Class<?> type) {
                return false;
            }
        };
        ActivityEventReader activityReader = new ActivityEventReader(eventManager, eventInfo, new EventCount()) {
            @Override public void start() { }
            @Override public void stop() { }
        };
        activityReader.init();
        EventExporter eventExporter = new EventExporter(eventManager, eventInfo, activityReader);
        eventManager.addExporter(eventExporter);
        relayManager.addExporterManager(eventManager);

        AppInfo appInfo = new AppInfo();
        appInfo.setAppId("petclinic");
        appInfo.setEventInfoList(List.of(eventInfo));
        appInfo.setLogInfoList(List.of(logInfo));

        // Initial states reflect config defaults (both false)
        Map<String, Map<String, Object>> initialStates = appMonManager.getAppToggleStates(List.of(appInfo));
        assertEquals(Boolean.FALSE, initialStates.get("petclinic").get("sqlEnabled"));
        assertEquals(Boolean.FALSE, initialStates.get("petclinic").get("logEnabled"));

        // Subscribe starts exporter manager, but disabled LogExporter stays stopped and suppresses read/broadcast
        relayManager.subscribe(session, "node1", false);
        assertTrue(logManager.isStarted());
        assertFalse(logExporter.isStarted());

        List<String> msgs = new ArrayList<>();
        logExporter.read(msgs, new CommandOptions());
        assertTrue(msgs.isEmpty());
        assertTrue(activityReader.hasSqlProfilingConfig());
        assertFalse(activityReader.isSqlProfilingEnabled());
        assertNull(activityReader.getSqlProfilingConfig());

        // Toggle log and SQL ON via MessageRelayManager
        relayManager.setLogEnabled("petclinic", true);
        relayManager.setSqlEnabled("petclinic", true);

        assertTrue(logExporter.isEnabled());
        assertTrue(logExporter.isStarted());
        Thread.sleep(50L);
        logExporter.read(msgs, new CommandOptions());
        assertEquals(1, msgs.size());
        assertTrue(msgs.get(0).contains("line1\nline2"));

        assertTrue(activityReader.isSqlProfilingEnabled());
        assertNotNull(activityReader.getSqlProfilingConfig());

        assertTrue(relayedMessages.contains("node1::app:log:petclinic:true"));
        assertTrue(relayedMessages.contains("node1::app:sql:petclinic:true"));

        Map<String, Map<String, Object>> updatedStates = appMonManager.getAppToggleStates(List.of(appInfo));
        assertEquals(Boolean.TRUE, updatedStates.get("petclinic").get("sqlEnabled"));
        assertEquals(Boolean.TRUE, updatedStates.get("petclinic").get("logEnabled"));
        assertEquals(Boolean.TRUE, updatedStates.get("petclinic").get("logOverridden"));

        // Toggle back OFF stops LogExporter and clears runtime SQL profiling
        relayManager.setLogEnabled("petclinic", false);
        relayManager.setSqlEnabled("petclinic", false);
        assertFalse(logExporter.isStarted());
        assertNull(activityReader.getSqlProfilingConfig());
        assertTrue(Thread.getAllStackTraces().keySet().stream()
                .noneMatch(t -> "appmon-log-tailer-app".equals(t.getName()) && t.isAlive()));

        appMonManager.destroy();
    }

    @Test
    void testSqlCaptureModesAndDemoParamSanitization() throws Exception {
        AppMonManager appMonManager = createAppMonManager();
        MessageRelayManager relayManager = appMonManager.getMessageRelayManager();

        List<String> adminMessages = new ArrayList<>();
        List<String> demoMessages = new ArrayList<>();

        RelaySession adminSession = createSession("admin-1", false);
        RelaySession demoSession = createSession("demo-1", true);

        MessageRelayer relayer = new MessageRelayer() {
            @Override
            public RelaySession findRelaySession(String id) {
                if ("admin-1".equals(id)) return adminSession;
                if ("demo-1".equals(id)) return demoSession;
                return null;
            }
            @Override
            public void relay(String message) {
            }
            @Override
            public void relay(RelaySession s, String message) {
                if ("admin-1".equals(s.getId())) {
                    adminMessages.add(message);
                } else if ("demo-1".equals(s.getId())) {
                    demoMessages.add(message);
                }
            }
        };
        relayManager.registerSession("admin-1", relayer);
        relayManager.registerSession("demo-1", relayer);

        EventInfo eventInfo = new EventInfo();
        eventInfo.setEventId("activity");
        eventInfo.setTarget("petclinic");
        ProfilingConfig profilingConfig = new ProfilingConfig();
        SqlProfilingConfig sqlConfig = new SqlProfilingConfig();
        sqlConfig.setEnabled(true);
        profilingConfig.setSqlProfilingConfig(sqlConfig);
        eventInfo.setProfilingConfig(profilingConfig);

        ExporterManager eventManager = new ExporterManager(ExporterType.EVENT, appMonManager, "petclinic") {
            @Override
            public boolean containsBean(Class<?> type) {
                return false;
            }
        };
        ActivityEventReader activityReader = new ActivityEventReader(eventManager, eventInfo, new EventCount()) {
            @Override public void start() { }
            @Override public void stop() { }
        };
        activityReader.init();
        EventExporter eventExporter = new EventExporter(eventManager, eventInfo, activityReader);
        eventManager.addExporter(eventExporter);
        relayManager.addExporterManager(eventManager);

        AppInfo appInfo = new AppInfo();
        appInfo.setAppId("petclinic");
        appInfo.setEventInfoList(List.of(eventInfo));

        relayManager.subscribe(adminSession, "node1", false);
        relayManager.subscribe(demoSession, "node1", false);

        relayManager.setSqlCaptureAll("petclinic", true);
        relayManager.setSqlCaptureParams("petclinic", true);
        assertTrue(activityReader.isCaptureAllSqlEnabled());
        assertTrue(activityReader.isCaptureSqlParamsEnabled());

        Map<String, Map<String, Object>> states = appMonManager.getAppToggleStates(List.of(appInfo));
        assertEquals(Boolean.TRUE, states.get("petclinic").get("sqlCaptureAll"));
        assertEquals(Boolean.TRUE, states.get("petclinic").get("sqlCaptureParams"));
        Object allExpiresAt = states.get("petclinic").get("sqlCaptureAllExpiresAt");
        Object paramsExpiresAt = states.get("petclinic").get("sqlCaptureParamsExpiresAt");
        assertTrue(allExpiresAt instanceof Long && ((Long) allExpiresAt) > System.currentTimeMillis());
        assertTrue(paramsExpiresAt instanceof Long && ((Long) paramsExpiresAt) > System.currentTimeMillis());

        Map<String, Map<String, Object>> demoStates = appMonManager.getAppToggleStates(
                List.of(appInfo), new String[] { "petclinic" }, true);
        assertEquals(Boolean.TRUE, demoStates.get("petclinic").get("sqlEnabled"));
        assertEquals(Boolean.TRUE, demoStates.get("petclinic").get("sqlCaptureAll"));
        assertFalse(demoStates.get("petclinic").containsKey("sqlCaptureParams"));
        assertFalse(demoStates.get("petclinic").containsKey("sqlCaptureParamsExpiresAt"));
        assertTrue(appMonManager.getAppToggleStates(
                List.of(appInfo), new String[] { "other" }, false).isEmpty());

        String rawTrace = "{\"id\":\"t1\",\"username\":\"j2ee\",\"reasons\":[\"capture-all\"]," +
                "\"statements\":[{\"sql\":\"SELECT * FROM OWNERS WHERE STATUS = 'OK' AND LAST_NAME = ?\"," +
                "\"type\":\"select\",\"count\":1,\"params\":[[\"'secretUser'\"]]}]}";
        eventExporter.broadcast("trace", rawTrace);

        String usernameOnlyTrace = "{\"id\":\"t2\",\"username\":\"alice\",\"reasons\":[\"slow-sql\"]," +
                "\"statements\":[{\"sql\":\"SELECT * FROM PETS\",\"type\":\"select\",\"count\":1}]}";
        eventExporter.broadcast("trace", usernameOnlyTrace);

        List<String> adminTraces = adminMessages.stream()
                .filter(m -> m.contains(":event/trace:"))
                .toList();
        List<String> demoTraces = demoMessages.stream()
                .filter(m -> m.contains(":event/trace:"))
                .toList();

        assertEquals(2, adminTraces.size());
        assertTrue(adminTraces.get(0).contains("'secretUser'"));
        assertTrue(adminTraces.get(0).contains("\"params\""));
        assertTrue(adminTraces.get(0).contains("\"username\":\"j2ee\""));
        assertTrue(adminTraces.get(1).contains("\"username\":\"alice\""));

        assertEquals(2, demoTraces.size());
        assertFalse(demoTraces.get(0).contains("secretUser"));
        assertFalse(demoTraces.get(0).contains("\"params\""));
        assertFalse(demoTraces.get(0).contains("\"username\""));
        assertFalse(demoTraces.get(0).contains("j2ee"));
        assertTrue(demoTraces.get(0).contains("STATUS = '?'"));
        assertFalse(demoTraces.get(1).contains("\"username\""));
        assertFalse(demoTraces.get(1).contains("alice"));
        assertFalse(demoMessages.stream().anyMatch(m -> m.contains("::app:sqlParams:")));

        // Disabling SQL profiling automatically clears capture-all and params modes
        relayManager.setSqlEnabled("petclinic", false);
        assertFalse(activityReader.isCaptureAllSqlEnabled());
        assertFalse(activityReader.isCaptureSqlParamsEnabled());

        appMonManager.destroy();
    }

    private RelaySession createSession(String id, boolean demo) {
        return new RelaySession() {
            private String[] apps = new String[] { "petclinic" };
            private String subscribedNodeId;
            private String focusedAppId;

            @Override public String getId() { return id; }
            @Override public String getTimeZone() { return "Asia/Seoul"; }
            @Override public String getSubscribedNodeId() { return subscribedNodeId; }
            @Override public void setSubscribedNodeId(String nodeId) { this.subscribedNodeId = nodeId; }
            @Override public String[] getSubscribedApps() { return apps; }
            @Override public void setSubscribedApps(String[] appIds) { this.apps = appIds; }
            @Override public void removeSubscribedApps() { this.apps = null; }
            @Override public String getFocusedAppId() { return focusedAppId; }
            @Override public void setFocusedAppId(String appId) { this.focusedAppId = appId; }
            @Override public boolean isDemo() { return demo; }
            @Override public boolean isValid() { return true; }
        };
    }

}
