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
package com.aspectran.aspectow.console.notification;

import com.aspectran.aspectow.console.auth.UserInfo;
import com.aspectran.aspectow.console.common.db.mapper.NotificationMapper;
import com.aspectran.aspectow.console.common.model.NotificationHistory;
import com.aspectran.aspectow.console.common.model.UserNotificationSetting;
import com.aspectran.core.activity.InstantAction;
import com.aspectran.core.activity.Translet;
import com.aspectran.core.activity.response.Response;
import com.aspectran.core.activity.response.stream.ResponseStream;
import com.aspectran.core.activity.response.transform.CustomTransformResponse;
import com.aspectran.core.activity.response.transform.CustomTransformer;
import com.aspectran.core.adapter.SessionAdapter;
import com.aspectran.web.activity.response.RestResponse;
import com.aspectran.web.sse.SseEmitter;
import com.aspectran.web.support.rest.response.FailureResponse;
import com.aspectran.web.support.rest.response.ResponsePayload;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.lang.reflect.Proxy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Unit tests for foreground SSE notification streaming in {@link NotificationServiceImpl}
 * and {@link NotificationActivity}.
 */
class NotificationServiceSseTest {

    private InMemoryNotificationState store;
    private TestableNotificationService notificationService;

    @BeforeEach
    void setUp() {
        store = new InMemoryNotificationState();
        NotificationMapper mapper = store.createMapperProxy();
        notificationService = new TestableNotificationService(mapper);
        notificationService.setNotificationEnabled(true);
        notificationService.setWebPushEnabled(false);
        notificationService.setSseEnabled(true);
    }

    @AfterEach
    void tearDown() {
        if (notificationService != null) {
            notificationService.destroy();
        }
    }

    @Test
    void testSseEnabledSwitchRespectsMasterSwitch() {
        assertTrue(notificationService.isSseEnabled());

        notificationService.setSseEnabled(false);
        assertFalse(notificationService.isSseEnabled());

        notificationService.setSseEnabled(true);
        notificationService.setNotificationEnabled(false);
        assertFalse(notificationService.isSseEnabled());
    }

    @Test
    void testSubscribeStreamReceivesConnectedAndDispatchedNotificationsWithoutWebPush() throws Exception {
        Long userId = 101L;
        store.addAllowedUser(userId);
        store.insertExistingUnread(userId, "Existing Alert");

        RecordingStream stream = new RecordingStream();
        SseEmitter emitter = notificationService.subscribeStream(userId);
        emitter.initialize(stream);

        String initial = stream.content();
        assertTrue(initial.contains("event:connected"));
        assertTrue(initial.contains("\"unreadCount\":1"));

        // Dispatch notification while Web Push is disabled -> SSE foreground delivery still fires
        notificationService.dispatchNotification(
                "NODE",
                "CRITICAL",
                "Node Down",
                "app-01 disconnected",
                "/nodes");

        String afterDispatch = stream.content();
        assertTrue(afterDispatch.contains("event:notification"));
        assertTrue(afterDispatch.contains("\"title\":\"Node Down\""));
        assertTrue(afterDispatch.contains("\"body\":\"app-01 disconnected\""));
        assertTrue(afterDispatch.contains("\"unreadCount\":2"));
    }

    @Test
    void testReadAndClearSynchronizeUnreadCountAcrossTabs() throws Exception {
        Long userId = 202L;
        store.addAllowedUser(userId);
        Long id1 = store.insertExistingUnread(userId, "First");
        store.insertExistingUnread(userId, "Second");

        RecordingStream tab1 = new RecordingStream();
        RecordingStream tab2 = new RecordingStream();
        SseEmitter e1 = notificationService.subscribeStream(userId);
        SseEmitter e2 = notificationService.subscribeStream(userId);
        e1.initialize(tab1);
        e2.initialize(tab2);

        notificationService.markAsRead(id1, userId);
        assertTrue(tab1.content().contains("event:unread-count"));
        assertTrue(tab1.content().contains("\"unreadCount\":1"));
        assertTrue(tab2.content().contains("\"unreadCount\":1"));

        notificationService.markAllAsRead(userId);
        assertTrue(tab2.content().contains("\"unreadCount\":0"));

        store.insertExistingUnread(userId, "Third");
        notificationService.clearNotificationHistory(userId);
        assertEquals(0L, store.countUnread(userId));
        assertTrue(tab1.content().endsWith("event:unread-count\ndata:{\"unreadCount\":0}\n\n"));
    }

    @Test
    void testPerUserOverflowPolicyClosesOldestTabAndDestroyCompletesAll() throws Exception {
        Long userId = 303L;
        List<SseEmitter> emitters = new ArrayList<>();
        for (int i = 0; i < 6; i++) {
            SseEmitter emitter = notificationService.subscribeStream(userId);
            emitter.initialize(new RecordingStream());
            emitters.add(emitter);
        }

        // Default per-user limit is 5 with CLOSE_OLDEST
        assertTrue(emitters.get(0).isCompleted(), "Oldest emitter should be evicted");
        for (int i = 1; i < 6; i++) {
            assertFalse(emitters.get(i).isCompleted());
        }

        notificationService.destroy();
        for (SseEmitter emitter : emitters) {
            assertTrue(emitter.isCompleted());
        }
    }

    @Test
    void testActivityConfigAndStreamAuthorization() {
        NotificationActivity activity = new NotificationActivity(notificationService, null);

        // Unauthenticated -> 401 CustomTransformResponse, null SseEmitter
        AtomicReference<Response> reserved = new AtomicReference<>();
        Translet anonTranslet = createTransletProxy(null, reserved);
        assertNull(activity.stream(anonTranslet));
        assertTrue(reserved.get() instanceof CustomTransformResponse ctr
                && ctr.getCustomTransformRule().getTransformer() instanceof FailureResponse fr
                && fr.getStatus() == 401);

        // Authenticated -> returns valid SseEmitter and sseEnabled=true in /config
        UserInfo user = new UserInfo();
        user.setUserId(404L);
        Translet authTranslet = createTransletProxy(user, new AtomicReference<>());
        RestResponse configResp = activity.getConfig(authTranslet);
        ResponsePayload payload = (ResponsePayload) configResp.getData();
        @SuppressWarnings("unchecked")
        Map<String, Object> configData = (Map<String, Object>) payload.getData();
        assertEquals(Boolean.TRUE, configData.get("sseEnabled"));

        SseEmitter emitter = activity.stream(authTranslet);
        assertNotNull(emitter);

        // SSE disabled -> 403 CustomTransformResponse, null SseEmitter
        notificationService.setSseEnabled(false);
        AtomicReference<Response> forbidden = new AtomicReference<>();
        Translet disabledTranslet = createTransletProxy(user, forbidden);
        assertNull(activity.stream(disabledTranslet));
        assertTrue(forbidden.get() instanceof CustomTransformResponse ctr
                && ctr.getCustomTransformRule().getTransformer() instanceof FailureResponse fr
                && fr.getStatus() == 403);
    }

    private static Translet createTransletProxy(UserInfo user, AtomicReference<Response> reservedResponse) {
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
                    String name = method.getName();
                    if ("getSessionAdapter".equals(name)) {
                        return sessionAdapter;
                    }
                    if ("response".equals(name) && args != null && args.length == 1) {
                        reservedResponse.set((Response) args[0]);
                        return null;
                    }
                    if ("transform".equals(name) && args != null && args.length == 1
                            && args[0] instanceof CustomTransformer transformer) {
                        reservedResponse.set(new CustomTransformResponse(transformer));
                        return null;
                    }
                    return null;
                });
    }

    private static class TestableNotificationService extends NotificationServiceImpl {

        TestableNotificationService(NotificationMapper notificationMapper) {
            super(notificationMapper, null);
        }

        @Override
        protected boolean hasCurrentActivity() {
            return true;
        }

        @Override
        protected <V> V executeInActivity(InstantAction<V> instantAction) {
            try {
                return instantAction.execute();
            } catch (Exception e) {
                throw new RuntimeException(e);
            }
        }
    }

    private static class InMemoryNotificationState {

        private final AtomicLong seq = new AtomicLong(1);
        private final Map<Long, UserNotificationSetting> settings = new ConcurrentHashMap<>();
        private final List<NotificationHistory> histories = new CopyOnWriteArrayList<>();

        void addAllowedUser(Long userId) {
            UserNotificationSetting setting = new UserNotificationSetting();
            setting.setUserId(userId);
            settings.put(userId, setting);
        }

        Long insertExistingUnread(Long userId, String title) {
            NotificationHistory history = new NotificationHistory();
            history.setUserId(userId);
            history.setCategory("NODE");
            history.setSeverity("INFO");
            history.setTitle(title);
            history.setMessage("msg");
            history.setReadYn("N");
            return insertHistory(history);
        }

        private Long insertHistory(NotificationHistory history) {
            long id = seq.getAndIncrement();
            history.setNotificationId(id);
            if (history.getReadYn() == null) {
                history.setReadYn("N");
            }
            histories.add(history);
            return id;
        }

        long countUnread(Long userId) {
            return histories.stream()
                    .filter(h -> userId.equals(h.getUserId()) && !"Y".equalsIgnoreCase(h.getReadYn()))
                    .count();
        }

        NotificationMapper createMapperProxy() {
            return (NotificationMapper) Proxy.newProxyInstance(
                    NotificationMapper.class.getClassLoader(),
                    new Class<?>[] { NotificationMapper.class },
                    (proxy, method, args) -> {
                        String name = method.getName();
                        return switch (name) {
                            case "getUserIdsByPermission", "getAllActiveUserIds" ->
                                    new ArrayList<>(settings.keySet());
                            case "getNotificationSettingByUserId" ->
                                    settings.get((Long) args[0]);
                            case "insertNotificationHistory" -> {
                                insertHistory((NotificationHistory) args[0]);
                                yield 1;
                            }
                            case "getUnreadNotificationCount" ->
                                    countUnread((Long) args[0]);
                            case "markNotificationAsRead" -> {
                                Long notifId = (Long) args[0];
                                Long uid = (Long) args[1];
                                histories.stream()
                                        .filter(h -> notifId.equals(h.getNotificationId()) && uid.equals(h.getUserId()))
                                        .forEach(h -> h.setReadYn("Y"));
                                yield 1;
                            }
                            case "markAllNotificationsAsRead" -> {
                                Long uid = (Long) args[0];
                                histories.stream()
                                        .filter(h -> uid.equals(h.getUserId()))
                                        .forEach(h -> h.setReadYn("Y"));
                                yield 1;
                            }
                            case "deleteAllNotificationHistory" -> {
                                Long uid = (Long) args[0];
                                histories.removeIf(h -> uid.equals(h.getUserId()));
                                yield 1;
                            }
                            case "getPushSubscriptionsByUserId", "getAllActivePushSubscriptions",
                                 "getAllPushSubscriptionsWithUser" ->
                                    Collections.emptyList();
                            default -> 0;
                        };
                    });
        }
    }

    private static class RecordingStream implements ResponseStream {
        private final ByteArrayOutputStream out = new ByteArrayOutputStream();
        private final AtomicBoolean open = new AtomicBoolean(true);
        private final List<Runnable> closeCallbacks = new ArrayList<>();

        @Override
        public synchronized void write(byte[] data) throws IOException {
            if (!open.get()) {
                throw new IOException("closed");
            }
            out.write(data);
        }

        @Override
        public synchronized void flush() throws IOException {
            out.flush();
        }

        @Override
        public void complete() {
            if (open.compareAndSet(true, false)) {
                for (Runnable cb : closeCallbacks) {
                    cb.run();
                }
            }
        }

        @Override
        public void completeWithError(Throwable cause) {
            complete();
        }

        @Override
        public boolean isOpen() {
            return open.get();
        }

        @Override
        public void onClose(Runnable callback) {
            closeCallbacks.add(callback);
        }

        @Override
        public void onTimeout(Runnable callback) {
        }

        @Override
        public void onError(Consumer<Throwable> callback) {
        }

        synchronized String content() {
            return out.toString(StandardCharsets.UTF_8);
        }
    }

}
