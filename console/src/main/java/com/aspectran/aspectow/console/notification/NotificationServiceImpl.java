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
import org.jspecify.annotations.NonNull;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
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

    private final NotificationMapper notificationMapper;
    private final WebPushManager webPushManager;
    private final WebPushDispatcher webPushDispatcher;

    @Autowired(required = false)
    public NotificationServiceImpl(@NonNull NotificationMapper notificationMapper, WebPushManager webPushManager) {
        this.notificationMapper = Objects.requireNonNull(notificationMapper, "notificationMapper must not be null");
        this.webPushManager = webPushManager;
        this.webPushDispatcher = new WebPushDispatcher(this.notificationMapper, webPushManager, this::executeInActivity);
    }

    @Override
    public boolean isWebPushEnabled() {
        return super.isWebPushEnabled() && (webPushManager != null && webPushManager.isWebPushEnabled());
    }

    @Destroy
    public void destroy() {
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
    }

    @Override
    public void markAllAsRead(Long userId) {
        notificationMapper.markAllNotificationsAsRead(userId);
    }

    @Override
    public void clearNotificationHistory(Long userId) {
        notificationMapper.deleteAllNotificationHistory(userId);
    }

    @Override
    public int sendTestNotification(Long userId) {
        if (!isNotificationEnabled()) {
            logger.info("Notification system is disabled; cannot send test notification");
            return 0;
        }

        List<PushSubscription> subscriptions = notificationMapper.getPushSubscriptionsByUserId(userId);
        if (subscriptions.isEmpty()) {
            logger.info("No push subscriptions found for user ID: {}", userId);
            return 0;
        }

        // Record to in-app notification history first so that realtime /notification/count
        // queries triggered by push receipt reflect the new unread item immediately
        Long notificationId = insertHistory(userId, "TEST", "INFO",
                "Test Notification",
                "Web Push test notification was successfully sent.",
                "/");

        if (!isWebPushEnabled() || webPushManager == null) {
            logger.info("Web Push is disabled; test notification recorded to in-app history only");
            return 0;
        }

        Map<Long, Long> notificationIdsByUser = (notificationId != null)
                ? Map.of(userId, notificationId)
                : Collections.emptyMap();
        return webPushDispatcher.sendToSubscriptions(
                subscriptions,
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
                if (targets != null && !targets.subscriptions().isEmpty() && isWebPushEnabled()) {
                    webPushDispatcher.dispatchAsync(
                            targets.subscriptions(), targets.notificationIdsByUser(),
                            title, message, targetUrl, tag);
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
                    if (targets != null && !targets.subscriptions().isEmpty() && isWebPushEnabled()) {
                        webPushDispatcher.sendToSubscriptions(
                                targets.subscriptions(), targets.notificationIdsByUser(),
                                title, message, targetUrl, tag);
                    }
                } catch (Exception e) {
                    logger.error("Error in asynchronous dispatchNotification task", e);
                }
            });
        }
    }

    private DispatchTargets recordNotificationAndFindPushTargets(
            String category, String severity, String title, String message, String targetUrl) {
        return executeInActivity(() -> {
            String requiredPerm = getRequiredPermission(category);
            List<Long> candidateUserIds = (requiredPerm != null)
                    ? notificationMapper.getUserIdsByPermission(requiredPerm)
                    : notificationMapper.getAllActiveUserIds();

            Set<Long> allowedUserIds = new HashSet<>();
            Map<Long, Long> notificationIdsByUser = new HashMap<>();
            if (candidateUserIds != null) {
                for (Long userId : candidateUserIds) {
                    UserNotificationSetting setting = notificationMapper.getNotificationSettingByUserId(userId);
                    if (setting != null && isCategoryAllowed(setting, category)) {
                        allowedUserIds.add(userId);
                        Long notificationId = insertHistory(userId, category, severity, title, message, targetUrl);
                        if (notificationId != null) {
                            notificationIdsByUser.put(userId, notificationId);
                        }
                    }
                }
            }

            if (allowedUserIds.isEmpty() || !isWebPushEnabled() || webPushManager == null) {
                return new DispatchTargets(Collections.emptyList(), Collections.emptyMap());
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
            return new DispatchTargets(targetsToSend, notificationIdsByUser);
        });
    }

    private record DispatchTargets(List<PushSubscription> subscriptions, Map<Long, Long> notificationIdsByUser) {
    }

    @Override
    public List<PushSubscription> getPushSubscriptionsByUserId(Long userId) {
        if (userId == null) {
            return Collections.emptyList();
        }
        return executeInActivity(() -> notificationMapper.getPushSubscriptionsByUserId(userId));
    }

    @Override
    public List<PushSubscription> getAllPushSubscriptionsWithUser() {
        return executeInActivity(notificationMapper::getAllPushSubscriptionsWithUser);
    }

    @Override
    public void deletePushSubscription(Long subscriptionId) {
        if (subscriptionId == null) {
            return;
        }
        executeInActivity(() -> {
            notificationMapper.deletePushSubscriptionById(subscriptionId);
            return null;
        });
    }

    @Override
    public int sendAdminTestPush(Long targetUserId, String title, String message) {
        if (!isWebPushEnabled() || webPushManager == null) {
            return 0;
        }

        List<PushSubscription> subscriptions = (targetUserId != null)
                ? executeInActivity(() -> notificationMapper.getPushSubscriptionsByUserId(targetUserId))
                : executeInActivity(notificationMapper::getAllActivePushSubscriptions);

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
        for (Long uid : targetUserIds) {
            try {
                Long notificationId = executeInActivity(() ->
                        insertHistory(uid, "TEST", "INFO", finalTitle, finalMessage, "/admin/notification/"));
                if (notificationId != null) {
                    notificationIdsByUser.put(uid, notificationId);
                }
            } catch (Exception e) {
                logger.warn("Failed to record admin test notification history for user ID: {}", uid, e);
            }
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
        PushSubscription sub = executeInActivity(() -> notificationMapper.getPushSubscriptionById(subscriptionId));
        if (sub == null) {
            return 0;
        }

        String title = "[Admin Test] Device Ping";
        String targetName = (sub.getUsername() != null ? sub.getUsername() : ("User #" + sub.getUserId()));
        String message = "Ping test notification to " + targetName + "'s device succeeded!";

        // Also record to in-app notification history for target user
        Long notificationId = null;
        if (sub.getUserId() != null) {
            try {
                notificationId = executeInActivity(() ->
                        insertHistory(sub.getUserId(), "TEST", "INFO", title, message, "/admin/notification/"));
            } catch (Exception e) {
                logger.warn("Failed to record device ping notification history for user ID: {}", sub.getUserId(), e);
            }
        }

        return webPushDispatcher.sendToSubscription(
                sub,
                notificationId,
                title,
                message,
                "/admin/notification/",
                "aspectow-device-ping-" + System.currentTimeMillis()
        );
    }

    @Override
    public int pruneStalePushSubscriptions(int olderThanDays) {
        if (olderThanDays <= 0) {
            olderThanDays = 30;
        }
        Instant cutoff = Instant.now().minus(olderThanDays, ChronoUnit.DAYS);
        Integer deleted = executeInActivity(() -> notificationMapper.deletePushSubscriptionsOlderThan(cutoff));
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
