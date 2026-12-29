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
package com.aspectran.aspectow.console.notification.alert;

import com.aspectran.aspectow.console.admin.NotificationAdminActivity;
import com.aspectran.aspectow.console.auth.UserInfo;
import com.aspectran.aspectow.console.common.db.mapper.NotificationMapper;
import com.aspectran.aspectow.console.common.db.mapper.SystemSettingMapper;
import com.aspectran.aspectow.console.common.model.SystemSetting;
import com.aspectran.aspectow.console.common.model.UserNotificationSetting;
import com.aspectran.aspectow.console.common.service.SystemSettingServiceImpl;
import com.aspectran.aspectow.console.notification.NotificationActivity;
import com.aspectran.aspectow.console.notification.NotificationService;
import com.aspectran.core.activity.Translet;
import com.aspectran.core.adapter.SessionAdapter;
import com.aspectran.core.context.ActivityContext;
import com.aspectran.utils.logging.LoggingGroupHelper;
import com.aspectran.web.activity.response.RestResponse;
import com.aspectran.web.support.rest.response.ResponsePayload;
import org.apache.ibatis.builder.xml.XMLMapperBuilder;
import org.apache.ibatis.datasource.pooled.PooledDataSource;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.Configuration;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.session.SqlSessionFactoryBuilder;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.h2.tools.RunScript;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.InputStream;
import java.io.InputStreamReader;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Unit tests for global {@code asc_system_setting} alert thresholds,
 * {@link MonitoringAlertEvaluator}, and {@link NotificationAdminActivity}.
 */
class MonitoringAlertEvaluatorTest {

    private InMemorySystemSettingStore store;
    private SystemSettingServiceImpl settingService;
    private RecordingNotificationService notificationService;
    private MonitoringAlertEvaluator evaluator;

    @BeforeEach
    void setUp() {
        store = new InMemorySystemSettingStore();
        settingService = new SystemSettingServiceImpl(store.createMapperProxy());
        notificationService = new RecordingNotificationService();
        evaluator = new MonitoringAlertEvaluator(notificationService, settingService, null);
    }

    @AfterEach
    void tearDown() {
        LoggingGroupHelper.clear();
    }

    @Test
    void testResourceThresholdValidationAndNormalization() {
        assertFalse(ResourceThresholds.isValid(null));
        assertFalse(ResourceThresholds.isValid(9));
        assertTrue(ResourceThresholds.isValid(10));
        assertTrue(ResourceThresholds.isValid(85));
        assertTrue(ResourceThresholds.isValid(100));
        assertFalse(ResourceThresholds.isValid(101));

        assertEquals(85, ResourceThresholds.normalize(null, 85));
        assertEquals(85, ResourceThresholds.normalize(5, 85));
        assertEquals(70, ResourceThresholds.normalize(70, 85));
        assertEquals(85, ResourceThresholds.normalize(120, 85));
    }

    @Test
    void testSystemSettingServiceCrudAndTypedGetters() {
        assertEquals(85, settingService.getIntSettingValue(ResourceThresholds.CPU_THRESHOLD_KEY, 85));
        assertFalse(settingService.getBooleanSettingValue("feature.enabled", false));

        settingService.saveSetting("feature.enabled", "Y", "Feature flag");
        assertTrue(settingService.getBooleanSettingValue("feature.enabled", false));

        settingService.saveSetting("feature.enabled", "false", null);
        assertFalse(settingService.getBooleanSettingValue("feature.enabled", true));
        assertEquals("Feature flag", settingService.getSetting("feature.enabled").getDescription());

        settingService.saveSetting("alert.cpu.threshold", "not-a-number");
        assertEquals(85, settingService.getIntSettingValue("alert.cpu.threshold", 85));
    }

    @Test
    void testEvaluatorUsesGlobalThresholdsAndCacheInvalidation() {
        settingService.saveSetting(ResourceThresholds.CPU_THRESHOLD_KEY, "75");
        settingService.saveSetting(ResourceThresholds.MEMORY_THRESHOLD_KEY, "80");

        // First violation -> still NORMAL (requires 2 consecutive violations)
        evaluator.evaluateMetric("node-1", "CPU", 78.0);
        assertEquals(MonitoringAlertEvaluator.AlertState.NORMAL, evaluator.getAlertState("node-1", "CPU"));
        assertTrue(notificationService.events.isEmpty());

        // Second consecutive violation -> transitions to ALERTING
        evaluator.evaluateMetric("node-1", "CPU", 79.0);
        assertEquals(MonitoringAlertEvaluator.AlertState.ALERTING, evaluator.getAlertState("node-1", "CPU"));
        assertEquals(1, notificationService.events.size());
        assertEquals("CRITICAL", notificationService.events.get(0).severity());
        assertTrue(notificationService.events.get(0).message().contains("Threshold: 75%"));

        // Recovery below 75% -> transitions to NORMAL
        evaluator.evaluateMetric("node-1", "CPU", 60.0);
        assertEquals(MonitoringAlertEvaluator.AlertState.NORMAL, evaluator.getAlertState("node-1", "CPU"));
        assertEquals(2, notificationService.events.size());
        assertEquals("RESOLVED", notificationService.events.get(1).severity());

        // Update threshold to 90% and invalidate cache -> 80% should no longer trigger
        settingService.saveSetting(ResourceThresholds.CPU_THRESHOLD_KEY, "90");
        evaluator.invalidateThresholdCache();
        evaluator.evaluateMetric("node-1", "CPU", 80.0);
        evaluator.evaluateMetric("node-1", "CPU", 82.0);
        assertEquals(MonitoringAlertEvaluator.AlertState.NORMAL, evaluator.getAlertState("node-1", "CPU"));
        assertEquals(2, notificationService.events.size());
    }

    @Test
    void testSampleLocalMetricsUsesActivityContextLoggingGroup() {
        LoggingGroupHelper.clear();
        assertNull(LoggingGroupHelper.get());

        ActivityContext activityContext = (ActivityContext) Proxy.newProxyInstance(
                ActivityContext.class.getClassLoader(),
                new Class<?>[] { ActivityContext.class },
                (proxy, method, args) -> "getName".equals(method.getName()) ? "console" : null);
        evaluator.setActivityContext(activityContext);

        evaluator.sampleLocalMetrics();

        assertFalse(store.loggingGroupsOnGetSetting.isEmpty());
        assertTrue(store.loggingGroupsOnGetSetting.stream().allMatch("console"::equals));
        assertNull(LoggingGroupHelper.get());
    }

    @Test
    void testAdminSaveThresholdsAuthorizationValidationAndCacheInvalidation() {
        settingService.saveSetting(ResourceThresholds.CPU_THRESHOLD_KEY, "85");
        settingService.saveSetting(ResourceThresholds.MEMORY_THRESHOLD_KEY, "85");

        // Prime evaluator cache at 85%
        evaluator.evaluateMetric("node-1", "MEMORY", 70.0);

        NotificationAdminActivity adminActivity = new NotificationAdminActivity(notificationService, null, null);
        adminActivity.setSystemSettingService(settingService);
        adminActivity.setMonitoringAlertEvaluator(evaluator);

        // Unauthenticated -> 401
        RestResponse unauthResp = adminActivity.saveThresholds(createTransletProxy(null), 70, 75);
        assertEquals(401, unauthResp.getStatus());

        // Non-SUPER_ADMIN (DEMO) -> 403
        UserInfo demoUser = new UserInfo();
        demoUser.setUserId(2L);
        demoUser.setRoles(Set.of("DEMO"));
        RestResponse demoResp = adminActivity.saveThresholds(createTransletProxy(demoUser), 70, 75);
        assertEquals(403, demoResp.getStatus());

        // Invalid threshold -> 400
        UserInfo superAdmin = new UserInfo();
        superAdmin.setUserId(1L);
        superAdmin.setRoles(Set.of("SUPER_ADMIN"));
        RestResponse badResp = adminActivity.saveThresholds(createTransletProxy(superAdmin), 5, 105);
        assertEquals(400, badResp.getStatus());

        // Valid save by SUPER_ADMIN -> 200 and updates settings + invalidates cache
        RestResponse okResp = adminActivity.saveThresholds(createTransletProxy(superAdmin), 65, 70);
        assertEquals(200, okResp.getStatus());
        assertTrue(((ResponsePayload) okResp.getData()).isSuccess());
        assertEquals("65", settingService.getSettingValue(ResourceThresholds.CPU_THRESHOLD_KEY));
        assertEquals("70", settingService.getSettingValue(ResourceThresholds.MEMORY_THRESHOLD_KEY));

        // Immediate evaluation uses updated 70% threshold without waiting for 3-minute TTL
        evaluator.evaluateMetric("node-1", "MEMORY", 72.0);
        evaluator.evaluateMetric("node-1", "MEMORY", 73.0);
        assertEquals(MonitoringAlertEvaluator.AlertState.ALERTING, evaluator.getAlertState("node-1", "MEMORY"));

        // User /notification/config exposes global thresholds read-only
        NotificationActivity userActivity = new NotificationActivity(notificationService, null);
        userActivity.setSystemSettingService(settingService);
        RestResponse configResp = userActivity.getConfig(createTransletProxy(demoUser));
        @SuppressWarnings("unchecked")
        Map<String, Object> configData = (Map<String, Object>) ((ResponsePayload) configResp.getData()).getData();
        @SuppressWarnings("unchecked")
        Map<String, Object> thresholds = (Map<String, Object>) configData.get("thresholds");
        assertEquals(65, thresholds.get("cpuThreshold"));
        assertEquals(70, thresholds.get("memoryThreshold"));
    }

    @Test
    void testH2SchemaAndMyBatisMappers() throws Exception {
        PooledDataSource dataSource = new PooledDataSource();
        dataSource.setDriver("org.h2.Driver");
        dataSource.setUrl("jdbc:h2:mem:test_global_settings;MODE=MariaDB;DB_CLOSE_DELAY=-1");
        dataSource.setUsername("sa");
        dataSource.setPassword("");

        try (Connection conn = dataSource.getConnection();
             InputStream schemaStream = getClass().getResourceAsStream(
                     "/com/aspectran/aspectow/console/config/db/aspectow-console-schema-h2.sql")) {
            assertNotNull(schemaStream);
            RunScript.execute(conn, new InputStreamReader(schemaStream, StandardCharsets.UTF_8));
        }

        Configuration config = new Configuration(new Environment("test", new JdbcTransactionFactory(), dataSource));
        config.setMapUnderscoreToCamelCase(true);
        config.addMapper(SystemSettingMapper.class);
        config.addMapper(NotificationMapper.class);

        try (InputStream is = getClass().getResourceAsStream(
                "/com/aspectran/aspectow/console/config/db/mapper/SystemSettingMapper.xml")) {
            new XMLMapperBuilder(is, config, "SystemSettingMapper.xml", config.getSqlFragments()).parse();
        }
        try (InputStream is = getClass().getResourceAsStream(
                "/com/aspectran/aspectow/console/config/db/mapper/NotificationMapper.xml")) {
            new XMLMapperBuilder(is, config, "NotificationMapper.xml", config.getSqlFragments()).parse();
        }

        SqlSessionFactory sqlSessionFactory = new SqlSessionFactoryBuilder().build(config);
        try (SqlSession session = sqlSessionFactory.openSession(true)) {
            SystemSettingMapper settingMapper = session.getMapper(SystemSettingMapper.class);
            NotificationMapper notificationMapper = session.getMapper(NotificationMapper.class);

            // Seeded global thresholds exist
            SystemSetting cpu = settingMapper.getSetting(ResourceThresholds.CPU_THRESHOLD_KEY);
            SystemSetting mem = settingMapper.getSetting(ResourceThresholds.MEMORY_THRESHOLD_KEY);
            assertNotNull(cpu);
            assertNotNull(mem);
            assertEquals("85", cpu.getSettingValue());
            assertEquals("85", mem.getSettingValue());

            List<SystemSetting> alertSettings = settingMapper.getSettingsByPrefix("alert.");
            assertEquals(2, alertSettings.size());

            // Insert / update / delete via SystemSettingMapper
            SystemSetting custom = new SystemSetting();
            custom.setSettingKey("custom.retention.days");
            custom.setSettingValue("30");
            custom.setDescription("Audit log retention days");
            Instant now = Instant.now();
            custom.setCreatedAt(now);
            custom.setUpdatedAt(now);
            settingMapper.insertSetting(custom);
            assertEquals("30", settingMapper.getSetting("custom.retention.days").getSettingValue());

            custom.setSettingValue("60");
            custom.setDescription(null);
            custom.setUpdatedAt(Instant.now());
            settingMapper.updateSetting(custom);
            SystemSetting updatedCustom = settingMapper.getSetting("custom.retention.days");
            assertEquals("60", updatedCustom.getSettingValue());
            assertEquals("Audit log retention days", updatedCustom.getDescription());

            settingMapper.deleteSetting("custom.retention.days");
            assertNull(settingMapper.getSetting("custom.retention.days"));

            // UserNotificationSetting insert/select/update without threshold columns (user_id 1 = seeded admin)
            UserNotificationSetting uns = new UserNotificationSetting();
            uns.setUserId(1L);
            uns.setPushEnabled("Y");
            uns.setNotifyNodeStatus("N");
            uns.setCreatedAt(now);
            uns.setUpdatedAt(now);
            notificationMapper.insertNotificationSetting(uns);

            UserNotificationSetting loaded = notificationMapper.getNotificationSettingByUserId(1L);
            assertNotNull(loaded);
            assertEquals("N", loaded.getNotifyNodeStatus());

            loaded.setNotifyNodeStatus("Y");
            loaded.setUpdatedAt(Instant.now());
            notificationMapper.updateNotificationSetting(loaded);
            assertEquals("Y", notificationMapper.getNotificationSettingByUserId(1L).getNotifyNodeStatus());
        }
    }

    private static Translet createTransletProxy(UserInfo user) {
        SessionAdapter sessionAdapter = (SessionAdapter) Proxy.newProxyInstance(
                SessionAdapter.class.getClassLoader(),
                new Class<?>[] { SessionAdapter.class },
                (proxy, method, args) -> {
                    if ("getAttribute".equals(method.getName()) && args != null && args.length == 1
                            && UserInfo.USERINFO_KEY.equals(args[0])) {
                        return user;
                    }
                    return null;
                });

        return (Translet) Proxy.newProxyInstance(
                Translet.class.getClassLoader(),
                new Class<?>[] { Translet.class },
                (proxy, method, args) -> {
                    if ("hasSessionAdapter".equals(method.getName())) {
                        return true;
                    }
                    if ("getSessionAdapter".equals(method.getName())) {
                        return sessionAdapter;
                    }
                    return null;
                });
    }

    private static class InMemorySystemSettingStore {

        private final Map<String, SystemSetting> settings = new ConcurrentHashMap<>();
        final List<String> loggingGroupsOnGetSetting = new ArrayList<>();

        SystemSettingMapper createMapperProxy() {
            return (SystemSettingMapper) Proxy.newProxyInstance(
                    SystemSettingMapper.class.getClassLoader(),
                    new Class<?>[] { SystemSettingMapper.class },
                    (proxy, method, args) -> switch (method.getName()) {
                        case "getSetting" -> {
                            loggingGroupsOnGetSetting.add(LoggingGroupHelper.get());
                            yield settings.get((String) args[0]);
                        }
                        case "getAllSettings" -> settings.values().stream()
                                .sorted(Comparator.comparing(SystemSetting::getSettingKey))
                                .toList();
                        case "getSettingsByPrefix" -> {
                            String prefix = (String) args[0];
                            yield settings.values().stream()
                                    .filter(s -> s.getSettingKey().startsWith(prefix))
                                    .sorted(Comparator.comparing(SystemSetting::getSettingKey))
                                    .toList();
                        }
                        case "insertSetting", "updateSetting" -> {
                            SystemSetting setting = (SystemSetting) args[0];
                            settings.put(setting.getSettingKey(), setting);
                            yield 1;
                        }
                        case "deleteSetting" -> {
                            settings.remove((String) args[0]);
                            yield 1;
                        }
                        default -> 0;
                    });
        }
    }

    private record DispatchedEvent(String category, String severity, String title, String message, String targetUrl) {
    }

    private static class RecordingNotificationService implements NotificationService {

        final List<DispatchedEvent> events = new ArrayList<>();

        @Override
        public boolean isNotificationEnabled() {
            return true;
        }

        @Override
        public boolean isWebPushEnabled() {
            return false;
        }

        @Override
        public boolean isSseEnabled() {
            return true;
        }

        @Override
        public void dispatchNotification(String category, String severity, String title, String message, String targetUrl) {
            events.add(new DispatchedEvent(category, severity, title, message, targetUrl));
        }

        @Override public com.aspectran.web.sse.SseEmitter subscribeStream(Long userId) { return null; }
        @Override public com.aspectran.aspectow.console.common.model.UserNotificationSetting getNotificationSetting(Long userId) { return null; }
        @Override public void saveNotificationSetting(com.aspectran.aspectow.console.common.model.UserNotificationSetting setting) {}
        @Override public void updateNotificationSetting(com.aspectran.aspectow.console.common.model.UserNotificationSetting setting) {}
        @Override public com.aspectran.aspectow.console.common.model.PushSubscription registerPushSubscription(Long userId, String endpoint, String p256dhKey, String authKey, String userAgent) { return null; }
        @Override public void unregisterPushSubscription(String endpoint) {}
        @Override public List<com.aspectran.aspectow.console.common.model.NotificationHistory> getNotificationHistory(Long userId, int limit) { return List.of(); }
        @Override public long getUnreadNotificationCount(Long userId) { return 0; }
        @Override public void markAsRead(Long notificationId, Long userId) {}
        @Override public void markAllAsRead(Long userId) {}
        @Override public void clearNotificationHistory(Long userId) {}
        @Override public int sendTestNotification(Long userId) { return 0; }
        @Override public List<com.aspectran.aspectow.console.common.model.PushSubscription> getPushSubscriptionsByUserId(Long userId) { return List.of(); }
        @Override public List<com.aspectran.aspectow.console.common.model.PushSubscription> getAllPushSubscriptionsWithUser() { return List.of(); }
        @Override public void deletePushSubscription(Long subscriptionId) {}
        @Override public int sendAdminTestPush(Long targetUserId, String title, String message) { return 0; }
        @Override public int sendAdminTestPushToSubscription(Long subscriptionId) { return 0; }
        @Override public int pruneStalePushSubscriptions(int olderThanDays) { return 0; }
        @Override public String regenerateVapidKey() { return null; }
    }

}
