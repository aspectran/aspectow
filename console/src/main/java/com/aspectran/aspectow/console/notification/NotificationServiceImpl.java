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

import com.aspectran.aspectow.console.common.db.mapper.NotificationMapper;
import com.aspectran.aspectow.console.common.model.NotificationHistory;
import com.aspectran.aspectow.console.common.model.PushSubscription;
import com.aspectran.aspectow.console.common.model.UserNotificationSetting;
import com.aspectran.core.component.bean.annotation.Autowired;
import com.aspectran.core.component.bean.annotation.Destroy;
import com.aspectran.mybatis.tx.SqlSessionTransactionTemplate;
import com.aspectran.mybatis.tx.TransactionDefinition;
import com.aspectran.web.sse.SseEmitter;
import com.aspectran.web.sse.SseEmitterGroup;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/**
 * Implementation of the {@link NotificationService}.
 *
 * <p>Created: 2026-11-17</p>
 */
public class NotificationServiceImpl extends NotificationSupport implements NotificationService {

    private static final Logger logger = LoggerFactory.getLogger(NotificationServiceImpl.class);

    private static final int MAX_SSE_EMITTERS_PER_USER = 5;

    private final NotificationMapper notificationMapper;

    @Nullable
    private final WebPushManager webPushManager;

    @Nullable
    private final SqlSessionTransactionTemplate txTemplate;

    private final WebPushDispatcher webPushDispatcher;

    private final SseEmitterGroup<Long> emitterGroup =
            new SseEmitterGroup<>(MAX_SSE_EMITTERS_PER_USER, SseEmitterGroup.OverflowPolicy.CLOSE_OLDEST);

    public NotificationServiceImpl(@NonNull NotificationMapper notificationMapper,
                                   @Nullable WebPushManager webPushManager) {
        this(notificationMapper, webPushManager, null);
    }

    @Autowired(required = false)
    public NotificationServiceImpl(@NonNull NotificationMapper notificationMapper,
                                   @Nullable WebPushManager webPushManager,
                                   @Nullable SqlSessionTransactionTemplate txTemplate) {
        this.notificationMapper = Objects.requireNonNull(notificationMapper, "notificationMapper must not be null");
        this.webPushManager = webPushManager;
        this.txTemplate = txTemplate;
        this.webPushDispatcher = new WebPushDispatcher(
                this.notificationMapper, webPushManager, txTemplate, this::executeInActivity, this::getLoggingGroup);
    }

    @Override
    public boolean isWebPushEnabled() {
        return super.isWebPushEnabled() && (webPushManager != null && webPushManager.isWebPushEnabled());
    }

    @Override
    public SseEmitter subscribeStream(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID must not be null");
        }
        try {
            return emitterGroup.add(userId, new SseEmitter(0L), emitter -> {
                long unreadCount = getUnreadNotificationCount(userId);
                emitter.send(SseEmitter.event()
                        .name("connected")
                        .data(Map.of("unreadCount", unreadCount)));
            });
        } catch (IOException e) {
            throw new UncheckedIOException("Failed to initialize SSE notification stream for user ID: " + userId, e);
        }
    }

    @Destroy
    public void destroy() {
        emitterGroup.completeAll();
        webPushDispatcher.shutdown();
    }

    @Override
    public UserNotificationSetting getNotificationSetting(Long userId) {
        if (userId == null) {
            return null;
        }
        return notificationMapper.getNotificationSettingByUserId(userId);
    }

    @Override
    public void saveNotificationSetting(UserNotificationSetting setting) {
        if (setting == null || setting.getUserId() == null) {
            throw new IllegalArgumentException("Setting and User ID must not be null");
        }
        UserNotificationSetting existing = notificationMapper.getNotificationSettingByUserId(setting.getUserId());
        if (existing == null) {
            Instant now = Instant.now();
            setting.setCreatedAt(now);
            setting.setUpdatedAt(now);
            notificationMapper.insertNotificationSetting(setting);
        } else {
            setting.setUpdatedAt(Instant.now());
            notificationMapper.updateNotificationSetting(setting);
        }
    }

    @Override
    public void updateNotificationSetting(UserNotificationSetting setting) {
        saveNotificationSetting(setting);
    }

    @Override
    public PushSubscription registerPushSubscription(Long userId, String endpoint, String p256dhKey, String authKey, String userAgent) {
        // Ensure notification setting exists and push is enabled for this user
        UserNotificationSetting setting = notificationMapper.getNotificationSettingByUserId(userId);
        if (setting == null) {
            setting = new UserNotificationSetting();
            setting.setUserId(userId);
            setting.setPushEnabled("Y");
            Instant now = Instant.now();
            setting.setCreatedAt(now);
            setting.setUpdatedAt(now);
            notificationMapper.insertNotificationSetting(setting);
        } else if (!"Y".equalsIgnoreCase(setting.getPushEnabled())) {
            setting.setPushEnabled("Y");
            setting.setUpdatedAt(Instant.now());
            notificationMapper.updateNotificationSetting(setting);
        }

        PushSubscription existing = notificationMapper.getPushSubscriptionByEndpoint(endpoint);
        if (existing != null) {
            existing.setUserId(userId);
            existing.setP256dhKey(p256dhKey);
            existing.setAuthKey(authKey);
            existing.setUserAgent(userAgent);
            Instant now = Instant.now();
            existing.setLastActiveAt(now);
            notificationMapper.updatePushSubscriptionLastActive(endpoint, now);
            return existing;
        }

        PushSubscription subscription = new PushSubscription();
        subscription.setUserId(userId);
        subscription.setEndpoint(endpoint);
        subscription.setP256dhKey(p256dhKey);
        subscription.setAuthKey(authKey);
        subscription.setUserAgent(userAgent);
        Instant now = Instant.now();
        subscription.setCreatedAt(now);
        subscription.setLastActiveAt(now);
        notificationMapper.insertPushSubscription(subscription);
        return subscription;
    }

    @Override
    public void unregisterPushSubscription(String endpoint) {
        notificationMapper.deletePushSubscriptionByEndpoint(endpoint);
    }

    @Override
    public List<NotificationHistory> getNotificationHistory(Long userId, int limit) {
        if (limit <= 0) {
            limit = 30;
        }
        return notificationMapper.getNotificationHistoryList(userId, limit);
    }

    @Override
    public long getUnreadNotificationCount(Long userId) {
        return notificationMapper.getUnreadNotificationCount(userId);
    }

    @Override
    public void markAsRead(Long notificationId, Long userId) {
        notificationMapper.markNotificationAsRead(notificationId, userId);
        publishUnreadCount(userId);
    }

    @Override
    public void markAllAsRead(Long userId) {
        notificationMapper.markAllNotificationsAsRead(userId);
        publishUnreadCount(userId);
    }

    @Override
    public void clearNotificationHistory(Long userId) {
        notificationMapper.deleteAllNotificationHistory(userId);
        publishUnreadCount(userId, 0L);
    }

    @Override
    public int sendTestNotification(Long userId) {
        if (!isNotificationEnabled()) {
            logger.info("Notification system is disabled; cannot send test notification");
            return 0;
        }

        // Commit subscription query and history insertion before performing external Web Push I/O
        boolean sseEligible = hasActiveSseSubscribers(userId);
        TestPushData testPush = executeTransaction(
                txTemplate, TransactionDefinition.requiresNew(), this::executeInActivity,
                () -> {
                    List<PushSubscription> subscriptions = notificationMapper.getPushSubscriptionsByUserId(userId);
                    if (subscriptions.isEmpty()) {
                        return null;
                    }
                    // Record to in-app notification history first so that realtime /notification/count
                    // queries triggered by push receipt reflect the new unread item immediately
                    Long notificationId = insertHistory(userId, "TEST", "INFO",
                            "Test Notification",
                            "Web Push test notification was successfully sent.",
                            "/");
                    Long unreadCount = (notificationId != null && sseEligible)
                            ? getUnreadNotificationCount(userId)
                            : null;
                    return new TestPushData(subscriptions, notificationId, unreadCount);
                });

        if (testPush == null) {
            logger.info("No push subscriptions found for user ID: {}", userId);
            return 0;
        }

        if (testPush.notificationId() != null && testPush.unreadCount() != null) {
            pushSseNotificationToUser(userId, testPush.notificationId(), "TEST", "INFO",
                    "Aspectow Console", "Test notification received successfully!",
                    "./", "test-alert", testPush.unreadCount());
        }

        if (!isWebPushEnabled() || webPushManager == null) {
            logger.info("Web Push is disabled; test notification recorded to in-app history only");
            return 0;
        }

        Map<Long, Long> notificationIdsByUser = (testPush.notificationId() != null)
                ? Map.of(userId, testPush.notificationId())
                : Collections.emptyMap();
        return webPushDispatcher.sendToSubscriptions(
                testPush.subscriptions(),
                notificationIdsByUser,
                "Aspectow Console",
                "Test notification received successfully!",
                "./",
                "test-alert"
        );
    }

    @Override
    public void dispatchNotification(String category, String severity, String title, String message, String targetUrl) {
        if (!isNotificationEnabled()) {
            return;
        }

        String tag = (category != null ? category.toLowerCase() : "default");
        if (hasCurrentActivity()) {
            // Within an active request activity context (e.g., LoginActivity, audit logging):
            // Perform DB operations (history recording and target push subscriptions query)
            // within the existing request transaction to prevent opening a second concurrent DB connection.
            try {
                DispatchTargets targets = recordNotificationAndFindPushTargets(
                        category, severity, title, message, targetUrl);
                if (targets != null) {
                    pushSseNotifications(targets, category, severity, title, message, targetUrl, tag);
                    if (!targets.subscriptions().isEmpty() && isWebPushEnabled()) {
                        webPushDispatcher.dispatchAsync(
                                targets.subscriptions(), targets.notificationIdsByUser(),
                                title, message, targetUrl, tag);
                    }
                }
            } catch (Exception e) {
                logger.error("Error dispatching notification in current activity", e);
            }
        } else {
            // Background / non-activity thread (e.g., scheduler, monitoring evaluator):
            // Delegate full workflow asynchronously via WebPushDispatcher with activity boundary
            webPushDispatcher.submit(() -> {
                try {
                    DispatchTargets targets = recordNotificationAndFindPushTargets(
                            category, severity, title, message, targetUrl);
                    if (targets != null) {
                        pushSseNotifications(targets, category, severity, title, message, targetUrl, tag);
                        if (!targets.subscriptions().isEmpty() && isWebPushEnabled()) {
                            webPushDispatcher.sendToSubscriptions(
                                    targets.subscriptions(), targets.notificationIdsByUser(),
                                    title, message, targetUrl, tag);
                        }
                    }
                } catch (Exception e) {
                    logger.error("Error in asynchronous dispatchNotification task", e);
                }
            });
        }
    }

    private DispatchTargets recordNotificationAndFindPushTargets(
            String category, String severity, String title, String message, String targetUrl) {
        return executeTransaction(txTemplate, TransactionDefinition.defaults(), this::executeInActivity, () -> {
            String requiredPerm = getRequiredPermission(category);
            List<Long> candidateUserIds = (requiredPerm != null)
                    ? notificationMapper.getUserIdsByPermission(requiredPerm)
                    : notificationMapper.getAllActiveUserIds();

            Set<Long> allowedUserIds = new HashSet<>();
            Map<Long, Long> notificationIdsByUser = new HashMap<>();
            Map<Long, Long> unreadCountsByUser = new HashMap<>();
            boolean sseEnabled = isSseEnabled();

            if (candidateUserIds != null) {
                for (Long userId : candidateUserIds) {
                    UserNotificationSetting setting = notificationMapper.getNotificationSettingByUserId(userId);
                    if (setting != null && isCategoryAllowed(setting, category)) {
                        allowedUserIds.add(userId);
                        Long notificationId = insertHistory(userId, category, severity, title, message, targetUrl);
                        if (notificationId != null) {
                            notificationIdsByUser.put(userId, notificationId);
                        }
                        if (sseEnabled && emitterGroup.hasKey(userId)) {
                            unreadCountsByUser.put(userId, notificationMapper.getUnreadNotificationCount(userId));
                        }
                    }
                }
            }

            if (allowedUserIds.isEmpty() || !isWebPushEnabled() || webPushManager == null) {
                return new DispatchTargets(Collections.emptyList(), notificationIdsByUser, unreadCountsByUser);
            }

            List<PushSubscription> targetsToSend = new ArrayList<>();
            List<PushSubscription> activeSubscriptions = notificationMapper.getAllActivePushSubscriptions();
            if (activeSubscriptions != null) {
                for (PushSubscription sub : activeSubscriptions) {
                    if (allowedUserIds.contains(sub.getUserId())) {
                        targetsToSend.add(sub);
                    }
                }
            }
            return new DispatchTargets(targetsToSend, notificationIdsByUser, unreadCountsByUser);
        });
    }

    private record DispatchTargets(List<PushSubscription> subscriptions,
                                   Map<Long, Long> notificationIdsByUser,
                                   Map<Long, Long> unreadCountsByUser) {
    }

    private record TestPushData(List<PushSubscription> subscriptions,
                                Long notificationId,
                                Long unreadCount) {
    }

    private record RecordedNotification(Long notificationId, Long unreadCount) {
    }

    @Override
    public List<PushSubscription> getPushSubscriptionsByUserId(Long userId) {
        if (userId == null) {
            return Collections.emptyList();
        }
        List<PushSubscription> subscriptions = executeTransaction(
                txTemplate, TransactionDefinition.readOnly(), this::executeInActivity,
                () -> notificationMapper.getPushSubscriptionsByUserId(userId));
        return (subscriptions != null ? subscriptions : Collections.emptyList());
    }

    @Override
    public List<PushSubscription> getAllPushSubscriptionsWithUser() {
        List<PushSubscription> subscriptions = executeTransaction(
                txTemplate, TransactionDefinition.readOnly(), this::executeInActivity,
                notificationMapper::getAllPushSubscriptionsWithUser);
        return (subscriptions != null ? subscriptions : Collections.emptyList());
    }

    @Override
    public void deletePushSubscription(Long subscriptionId) {
        if (subscriptionId == null) {
            return;
        }
        executeTransactionWithoutResult(
                txTemplate, TransactionDefinition.defaults(), this::executeInActivity,
                () -> notificationMapper.deletePushSubscriptionById(subscriptionId));
    }

    @Override
    public int sendAdminTestPush(Long targetUserId, String title, String message) {
        if (!isWebPushEnabled() || webPushManager == null) {
            return 0;
        }

        List<PushSubscription> subscriptions = (targetUserId != null)
                ? executeTransaction(txTemplate, REQUIRES_NEW_READ_ONLY, this::executeInActivity,
                        () -> notificationMapper.getPushSubscriptionsByUserId(targetUserId))
                : executeTransaction(txTemplate, REQUIRES_NEW_READ_ONLY, this::executeInActivity,
                        notificationMapper::getAllActivePushSubscriptions);

        String finalTitle = (title != null && !title.isBlank()) ? title : "[Admin Test] Push Notification";
        String finalMessage = (message != null && !message.isBlank())
                ? message
                : "This is an administrative test push notification from Aspectow Console.";

        // Also record to in-app notification history for target users
        Set<Long> targetUserIds = new HashSet<>();
        if (targetUserId != null) {
            targetUserIds.add(targetUserId);
        } else if (subscriptions != null) {
            for (PushSubscription sub : subscriptions) {
                if (sub.getUserId() != null) {
                    targetUserIds.add(sub.getUserId());
                }
            }
        }

        Map<Long, Long> notificationIdsByUser = new HashMap<>();
        Map<Long, Long> unreadCountsByUser = new HashMap<>();
        boolean sseEnabled = isSseEnabled();
        for (Long uid : targetUserIds) {
            try {
                boolean queryUnread = sseEnabled && emitterGroup.hasKey(uid);
                RecordedNotification recorded = executeTransaction(
                        txTemplate, TransactionDefinition.requiresNew(), this::executeInActivity,
                        () -> {
                            Long notificationId = insertHistory(
                                    uid, "TEST", "INFO", finalTitle, finalMessage, "/admin/notification/");
                            Long unreadCount = (notificationId != null && queryUnread)
                                    ? notificationMapper.getUnreadNotificationCount(uid)
                                    : null;
                            return new RecordedNotification(notificationId, unreadCount);
                        });
                if (recorded != null && recorded.notificationId() != null) {
                    notificationIdsByUser.put(uid, recorded.notificationId());
                    if (recorded.unreadCount() != null) {
                        unreadCountsByUser.put(uid, recorded.unreadCount());
                    }
                }
            } catch (Exception e) {
                logger.warn("Failed to record admin test notification history for user ID: {}", uid, e);
            }
        }

        if (sseEnabled && !notificationIdsByUser.isEmpty()) {
            String tag = "aspectow-admin-test-" + System.currentTimeMillis();
            pushSseNotifications(new DispatchTargets(Collections.emptyList(), notificationIdsByUser, unreadCountsByUser),
                    "TEST", "INFO", finalTitle, finalMessage, "/admin/notification/", tag);
        }

        if (subscriptions == null || subscriptions.isEmpty()) {
            return 0;
        }

        return webPushDispatcher.sendToSubscriptions(
                subscriptions,
                notificationIdsByUser,
                finalTitle,
                finalMessage,
                "/admin/notification/",
                "aspectow-admin-test-" + System.currentTimeMillis()
        );
    }

    @Override
    public int sendAdminTestPushToSubscription(Long subscriptionId) {
        if (!isWebPushEnabled() || webPushManager == null || subscriptionId == null) {
            return 0;
        }
        PushSubscription sub = executeTransaction(
                txTemplate, REQUIRES_NEW_READ_ONLY, this::executeInActivity,
                () -> notificationMapper.getPushSubscriptionById(subscriptionId));
        if (sub == null) {
            return 0;
        }

        String title = "[Admin Test] Device Ping";
        String targetName = (sub.getUsername() != null ? sub.getUsername() : ("User #" + sub.getUserId()));
        String message = "Ping test notification to " + targetName + "'s device succeeded!";

        // Also record to in-app notification history for target user before external push I/O
        RecordedNotification recorded = null;
        if (sub.getUserId() != null) {
            try {
                boolean queryUnread = hasActiveSseSubscribers(sub.getUserId());
                recorded = executeTransaction(
                        txTemplate, TransactionDefinition.requiresNew(), this::executeInActivity,
                        () -> {
                            Long notificationId = insertHistory(
                                    sub.getUserId(), "TEST", "INFO", title, message, "/admin/notification/");
                            Long unreadCount = (notificationId != null && queryUnread)
                                    ? notificationMapper.getUnreadNotificationCount(sub.getUserId())
                                    : null;
                            return new RecordedNotification(notificationId, unreadCount);
                        });
            } catch (Exception e) {
                logger.warn("Failed to record device ping notification history for user ID: {}", sub.getUserId(), e);
            }
        }

        Long notificationId = (recorded != null ? recorded.notificationId() : null);
        String tag = "aspectow-device-ping-" + System.currentTimeMillis();
        if (notificationId != null && recorded.unreadCount() != null) {
            pushSseNotificationToUser(sub.getUserId(), notificationId, "TEST", "INFO",
                    title, message, "/admin/notification/", tag, recorded.unreadCount());
        }

        return webPushDispatcher.sendToSubscription(
                sub,
                notificationId,
                title,
                message,
                "/admin/notification/",
                tag
        );
    }

    @Override
    public int pruneStalePushSubscriptions(int olderThanDays) {
        if (olderThanDays <= 0) {
            olderThanDays = 30;
        }
        Instant cutoff = Instant.now().minus(olderThanDays, ChronoUnit.DAYS);
        Integer deleted = executeTransaction(
                txTemplate, TransactionDefinition.defaults(), this::executeInActivity,
                () -> notificationMapper.deletePushSubscriptionsOlderThan(cutoff));
        int count = (deleted != null ? deleted : 0);
        logger.info("Pruned {} stale push subscriptions older than {} days (cutoff: {})", count, olderThanDays, cutoff);
        return count;
    }

    @Override
    public String regenerateVapidKey() throws Exception {
        if (webPushManager == null) {
            throw new IllegalStateException("WebPushManager is not configured");
        }
        return webPushManager.regenerateVapidKeyPair();
    }

    private boolean hasActiveSseSubscribers(Long userId) {
        return (isSseEnabled() && userId != null && emitterGroup.hasKey(userId));
    }

    private void publishUnreadCount(Long userId) {
        if (!hasActiveSseSubscribers(userId)) {
            return;
        }
        long unreadCount = getUnreadNotificationCount(userId);
        publishUnreadCount(userId, unreadCount);
    }

    private void publishUnreadCount(Long userId, long unreadCount) {
        if (!hasActiveSseSubscribers(userId)) {
            return;
        }
        emitterGroup.send(userId, event -> event
                .name("unread-count")
                .data(Map.of("unreadCount", Math.max(0L, unreadCount))));
    }

    private void pushSseNotifications(@NonNull DispatchTargets targets,
                                      String category, String severity,
                                      String title, String message,
                                      String targetUrl, String tag) {
        if (!isSseEnabled() || emitterGroup.isEmpty() || targets.notificationIdsByUser().isEmpty()) {
            return;
        }
        for (Map.Entry<Long, Long> entry : targets.notificationIdsByUser().entrySet()) {
            Long userId = entry.getKey();
            if (userId != null && emitterGroup.hasKey(userId)) {
                Long unreadCount = targets.unreadCountsByUser().get(userId);
                pushSseNotificationToUser(userId, entry.getValue(), category, severity,
                        title, message, targetUrl, tag, unreadCount);
            }
        }
    }

    private void pushSseNotificationToUser(Long userId, Long notificationId,
                                           String category, String severity,
                                           String title, String message,
                                           String targetUrl, String tag,
                                           Long unreadCount) {
        if (!hasActiveSseSubscribers(userId)) {
            return;
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        if (notificationId != null) {
            payload.put("notificationId", notificationId);
        }
        if (category != null) {
            payload.put("category", category);
        }
        if (severity != null) {
            payload.put("severity", severity);
        }
        payload.put("title", title != null ? title : "");
        payload.put("body", message != null ? message : "");
        payload.put("targetUrl", targetUrl != null ? targetUrl : "./");
        payload.put("tag", tag != null ? tag : "aspectow-notification");
        if (unreadCount != null) {
            payload.put("unreadCount", Math.max(0L, unreadCount));
        }
        emitterGroup.send(userId, event -> event
                .name("notification")
                .data(payload));
    }

    private Long insertHistory(Long userId, String category, String severity,
                               String title, String message, String targetUrl) {
        NotificationHistory history = new NotificationHistory();
        history.setUserId(userId);
        history.setCategory(category);
        history.setSeverity(severity);
        history.setTitle(title);
        history.setMessage(message);
        history.setTargetUrl(targetUrl);
        history.setCreatedAt(Instant.now());
        notificationMapper.insertNotificationHistory(history);
        return history.getNotificationId();
    }

    protected String getRequiredPermission(String category) {
        if (category == null) {
            return null;
        }
        return switch (category.toUpperCase()) {
            case "NODE", "MONITORING", "SYSTEM" -> "MONITOR_VIEW";
            case "COMMAND" -> "COMMAND_EXECUTE";
            case "BUILD" -> "BUILD_VIEW";
            case "SECURITY" -> "USER_MANAGE";
            case "SCHEDULER" -> "NODE_MANAGE";
            default -> null;
        };
    }

    private boolean isCategoryAllowed(UserNotificationSetting setting, String category) {
        if (category == null) {
            return true;
        }
        return switch (category.toUpperCase()) {
            case "NODE", "MONITORING", "SYSTEM" -> setting.isNotifyNodeStatusEnabled();
            case "SCHEDULER" -> setting.isNotifySchedulerFailEnabled();
            case "BUILD" -> setting.isNotifyBuildResultEnabled();
            case "SECURITY" -> setting.isNotifySecurityAlertEnabled();
            case "COMMAND" -> setting.isNotifyCommandFinishEnabled();
            default -> true;
        };
    }

}
