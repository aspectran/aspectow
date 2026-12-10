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
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Implementation of the {@link NotificationService}.
 *
 * <p>Created: 2026-11-17</p>
 */
public class NotificationServiceImpl extends NotificationSupport implements NotificationService {

    private static final Logger logger = LoggerFactory.getLogger(NotificationServiceImpl.class);

    private final NotificationMapper notificationMapper;
    private final WebPushManager webPushManager;
    private final ExecutorService dispatchExecutor;

    @Autowired(required = false)
    public NotificationServiceImpl(NotificationMapper notificationMapper, WebPushManager webPushManager) {
        this.notificationMapper = notificationMapper;
        this.webPushManager = webPushManager;
        this.dispatchExecutor = Executors.newFixedThreadPool(4, r -> {
            Thread t = new Thread(r, "WebPushDispatcher");
            t.setDaemon(true);
            return t;
        });
    }

    @Override
    public boolean isWebPushEnabled() {
        return super.isWebPushEnabled() && (webPushManager != null && webPushManager.isWebPushEnabled());
    }

    @Destroy
    public void destroy() {
        dispatchExecutor.shutdown();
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
        NotificationHistory history = new NotificationHistory();
        history.setUserId(userId);
        history.setCategory("TEST");
        history.setSeverity("INFO");
        history.setTitle("Test Notification");
        history.setMessage("Web Push test notification was successfully sent.");
        history.setTargetUrl("/");
        history.setCreatedAt(Instant.now());
        notificationMapper.insertNotificationHistory(history);

        int sentCount = 0;
        if (webPushManager != null && isWebPushEnabled()) {
            long unreadCount = notificationMapper.getUnreadNotificationCount(userId);
            String payloadJson = buildPayloadJson(
                    "Aspectow Console",
                    "Test notification received successfully!",
                    "./",
                    "test-alert",
                    unreadCount,
                    history.getNotificationId()
            );

            for (PushSubscription sub : subscriptions) {
                try {
                    int status = webPushManager.sendPushNotification(sub, payloadJson);
                    if (status >= 200 && status < 300) {
                        notificationMapper.updatePushSubscriptionLastActive(sub.getEndpoint(), Instant.now());
                        sentCount++;
                    } else if (status == 401 || status == 404 || status == 410) {
                        // Endpoint invalid (VAPID key mismatch) or expired
                        logger.info("Removing invalid/expired push subscription endpoint: {} (status: {})", sub.getEndpoint(), status);
                        notificationMapper.deletePushSubscriptionByEndpoint(sub.getEndpoint());
                    }
                } catch (Exception e) {
                    logger.error("Failed to send test push notification to endpoint: {}", sub.getEndpoint(), e);
                }
            }
        } else {
            logger.info("Web Push is disabled; test notification recorded to in-app history only");
        }

        return sentCount;
    }

    @Override
    public void dispatchNotification(String category, String severity, String title, String message, String targetUrl) {
        if (!isNotificationEnabled()) {
            return;
        }

        if (hasCurrentActivity()) {
            // Within an active request activity context (e.g., LoginActivity, audit logging):
            // Perform DB operations (history recording and target push subscriptions query)
            // within the existing request transaction to prevent opening a second concurrent DB connection.
            try {
                DispatchTargets targets = recordNotificationAndFindPushTargets(
                        category, severity, title, message, targetUrl);
                if (targets != null && !targets.subscriptions().isEmpty() && isWebPushEnabled() && webPushManager != null) {
                    dispatchExecutor.submit(() -> sendWebPushes(targets, title, message, targetUrl, category));
                }
            } catch (Exception e) {
                logger.error("Error dispatching notification in current activity", e);
            }
        } else {
            // Background / non-activity thread (e.g., scheduler, monitoring evaluator):
            // Delegate full workflow asynchronously via dispatchExecutor with activity boundary
            dispatchExecutor.submit(() -> {
                try {
                    DispatchTargets targets = recordNotificationAndFindPushTargets(
                            category, severity, title, message, targetUrl);
                    if (targets != null && !targets.subscriptions().isEmpty() && isWebPushEnabled() && webPushManager != null) {
                        sendWebPushes(targets, title, message, targetUrl, category);
                    }
                } catch (Exception e) {
                    logger.error("Error in asynchronous dispatchNotification task", e);
                }
            });
        }
    }

    private record DispatchTargets(List<PushSubscription> subscriptions, Map<Long, Long> notificationIdsByUser) {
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

                        NotificationHistory history = new NotificationHistory();
                        history.setUserId(userId);
                        history.setCategory(category);
                        history.setSeverity(severity);
                        history.setTitle(title);
                        history.setMessage(message);
                        history.setTargetUrl(targetUrl);
                        history.setCreatedAt(Instant.now());
                        notificationMapper.insertNotificationHistory(history);
                        if (history.getNotificationId() != null) {
                            notificationIdsByUser.put(userId, history.getNotificationId());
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

    private void sendWebPushes(@NonNull DispatchTargets targets,
                               String title, String message, String targetUrl, String category) {
        List<PushSubscription> targetsToSend = targets.subscriptions();
        Map<Long, Long> notificationIdsByUser = targets.notificationIdsByUser();
        String tag = (category != null ? category.toLowerCase() : "default");
        Map<Long, Long> unreadCounts = fetchUnreadCounts(targetsToSend);
        Map<Long, String> payloadByUser = new HashMap<>();
        List<String> successEndpoints = new ArrayList<>();
        List<String> expiredEndpoints = new ArrayList<>();

        for (PushSubscription sub : targetsToSend) {
            try {
                Long uid = sub.getUserId();
                String payloadJson = payloadByUser.computeIfAbsent(uid, id -> {
                    Long count = (id != null ? unreadCounts.get(id) : null);
                    Long notificationId = (id != null ? notificationIdsByUser.get(id) : null);
                    return buildPayloadJson(title, message, targetUrl, tag, count, notificationId);
                });
                int status = webPushManager.sendPushNotification(sub, payloadJson);
                if (status >= 200 && status < 300) {
                    successEndpoints.add(sub.getEndpoint());
                } else if (status == 401 || status == 404 || status == 410) {
                    expiredEndpoints.add(sub.getEndpoint());
                }
            } catch (Exception e) {
                logger.error("Error dispatching push notification to {}", sub.getEndpoint(), e);
            }
        }

        if (!successEndpoints.isEmpty() || !expiredEndpoints.isEmpty()) {
            executeInActivity(() -> {
                Instant now = Instant.now();
                for (String ep : successEndpoints) {
                    try {
                        notificationMapper.updatePushSubscriptionLastActive(ep, now);
                    } catch (Exception ignored) {
                    }
                }
                for (String ep : expiredEndpoints) {
                    try {
                        notificationMapper.deletePushSubscriptionByEndpoint(ep);
                    } catch (Exception ignored) {
                    }
                }
                return null;
            });
        }
    }

    @Override
    public List<PushSubscription> getPushSubscriptionsByUserId(Long userId) {
        if (notificationMapper == null || userId == null) {
            return Collections.emptyList();
        }
        return executeInActivity(() -> notificationMapper.getPushSubscriptionsByUserId(userId));
    }

    @Override
    public List<PushSubscription> getAllPushSubscriptionsWithUser() {
        if (notificationMapper == null) {
            return Collections.emptyList();
        }
        return executeInActivity(notificationMapper::getAllPushSubscriptionsWithUser);
    }

    @Override
    public void deletePushSubscription(Long subscriptionId) {
        if (notificationMapper == null || subscriptionId == null) {
            return;
        }
        executeInActivity(() -> {
            notificationMapper.deletePushSubscriptionById(subscriptionId);
            return null;
        });
    }

    @Override
    public int sendAdminTestPush(Long targetUserId, String title, String message) {
        if (!isWebPushEnabled() || webPushManager == null || notificationMapper == null) {
            return 0;
        }

        List<PushSubscription> subscriptions;
        if (targetUserId != null) {
            subscriptions = executeInActivity(() -> notificationMapper.getPushSubscriptionsByUserId(targetUserId));
        } else {
            subscriptions = executeInActivity(notificationMapper::getAllActivePushSubscriptions);
        }

        String finalTitle = (title != null && !title.isBlank()) ? title : "[Admin Test] Push Notification";
        String finalMessage = (message != null && !message.isBlank()) ? message : "This is an administrative test push notification from Aspectow Console.";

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
                NotificationHistory history = new NotificationHistory();
                history.setUserId(uid);
                history.setCategory("TEST");
                history.setSeverity("INFO");
                history.setTitle(finalTitle);
                history.setMessage(finalMessage);
                history.setTargetUrl("/admin/notification/");
                history.setCreatedAt(Instant.now());
                executeInActivity(() -> {
                    notificationMapper.insertNotificationHistory(history);
                    return null;
                });
                if (history.getNotificationId() != null) {
                    notificationIdsByUser.put(uid, history.getNotificationId());
                }
            } catch (Exception e) {
                logger.warn("Failed to record admin test notification history for user ID: {}", uid, e);
            }
        }

        if (subscriptions == null || subscriptions.isEmpty()) {
            return 0;
        }

        Map<Long, Long> unreadCounts = fetchUnreadCounts(subscriptions);
        Map<Long, String> payloadByUser = new HashMap<>();
        String tag = "aspectow-admin-test-" + System.currentTimeMillis();

        int sentCount = 0;
        for (PushSubscription sub : subscriptions) {
            try {
                Long uid = sub.getUserId();
                String payload = payloadByUser.computeIfAbsent(uid, id -> {
                    Long count = (id != null ? unreadCounts.get(id) : null);
                    Long notificationId = (id != null ? notificationIdsByUser.get(id) : null);
                    return buildPayloadJson(finalTitle, finalMessage, "./", tag, count, notificationId);
                });
                int status = webPushManager.sendPushNotification(sub, payload);
                if (status >= 200 && status < 300) {
                    Instant now = Instant.now();
                    executeInActivity(() -> {
                        notificationMapper.updatePushSubscriptionLastActive(sub.getEndpoint(), now);
                        return null;
                    });
                    sentCount++;
                } else if (status == 401 || status == 404 || status == 410) {
                    executeInActivity(() -> {
                        notificationMapper.deletePushSubscriptionByEndpoint(sub.getEndpoint());
                        return null;
                    });
                }
            } catch (Exception e) {
                logger.warn("Failed to dispatch admin test push to {}: {}", sub.getEndpoint(), e.getMessage());
            }
        }
        return sentCount;
    }

    @Override
    public int sendAdminTestPushToSubscription(Long subscriptionId) {
        if (webPushManager == null || !isWebPushEnabled() || subscriptionId == null) {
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
                NotificationHistory history = new NotificationHistory();
                history.setUserId(sub.getUserId());
                history.setCategory("TEST");
                history.setSeverity("INFO");
                history.setTitle(title);
                history.setMessage(message);
                history.setTargetUrl("/admin/notification/");
                history.setCreatedAt(Instant.now());
                executeInActivity(() -> {
                    notificationMapper.insertNotificationHistory(history);
                    return null;
                });
                notificationId = history.getNotificationId();
            } catch (Exception e) {
                logger.warn("Failed to record device ping notification history for user ID: {}", sub.getUserId(), e);
            }
        }

        Long unreadCount = null;
        if (sub.getUserId() != null) {
            try {
                unreadCount = executeInActivity(() -> notificationMapper.getUnreadNotificationCount(sub.getUserId()));
            } catch (Exception ignored) {
            }
        }
        String payload = buildPayloadJson(
                title,
                message,
                "./",
                "aspectow-device-ping-" + System.currentTimeMillis(),
                unreadCount,
                notificationId
        );

        try {
            int status = webPushManager.sendPushNotification(sub, payload);
            if (status >= 200 && status < 300) {
                Instant now = Instant.now();
                executeInActivity(() -> {
                    notificationMapper.updatePushSubscriptionLastActive(sub.getEndpoint(), now);
                    return null;
                });
                return 1;
            } else if (status == 401 || status == 404 || status == 410) {
                logger.info("Device subscription {} is expired/invalid (status: {}), removing...", subscriptionId, status);
                executeInActivity(() -> {
                    notificationMapper.deletePushSubscriptionByEndpoint(sub.getEndpoint());
                    return null;
                });
                return -1;
            }
        } catch (Exception e) {
            logger.warn("Failed to dispatch device ping push to subscription {}: {}", subscriptionId, e.getMessage());
        }
        return 0;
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
        if (category == null) return true;
        return switch (category.toUpperCase()) {
            case "NODE", "MONITORING", "SYSTEM" -> setting.isNotifyNodeStatusEnabled();
            case "SCHEDULER" -> setting.isNotifySchedulerFailEnabled();
            case "BUILD" -> setting.isNotifyBuildResultEnabled();
            case "SECURITY" -> setting.isNotifySecurityAlertEnabled();
            case "COMMAND" -> setting.isNotifyCommandFinishEnabled();
            default -> true;
        };
    }

    private @NonNull Map<Long, Long> fetchUnreadCounts(@NonNull List<PushSubscription> subscriptions) {
        Set<Long> userIds = new HashSet<>();
        for (PushSubscription sub : subscriptions) {
            if (sub.getUserId() != null) {
                userIds.add(sub.getUserId());
            }
        }
        if (userIds.isEmpty()) {
            return Collections.emptyMap();
        }
        try {
            return executeInActivity(() -> {
                Map<Long, Long> counts = new HashMap<>();
                for (Long uid : userIds) {
                    counts.put(uid, notificationMapper.getUnreadNotificationCount(uid));
                }
                return counts;
            });
        } catch (Exception e) {
            logger.warn("Failed to query unread notification counts for push payloads: {}", e.getMessage());
            return Collections.emptyMap();
        }
    }

    private @NonNull String buildPayloadJson(String title, String body, String targetUrl, String tag,
                                            Long unreadCount, Long notificationId) {
        StringBuilder sb = new StringBuilder();
        sb.append("{");
        sb.append("\"title\":\"").append(escapeJson(title)).append("\",");
        sb.append("\"body\":\"").append(escapeJson(body)).append("\",");
        sb.append("\"icon\":\"./assets/icons/icon-192x192.png\",");
        sb.append("\"badge\":\"./assets/icons/icon-192x192.png\",");
        sb.append("\"targetUrl\":\"").append(escapeJson(targetUrl != null ? targetUrl : "./")).append("\",");
        sb.append("\"tag\":\"").append(escapeJson(tag != null ? tag : "aspectow-notification")).append("\"");
        if (unreadCount != null) {
            sb.append(",\"unreadCount\":").append(Math.max(0L, unreadCount));
        }
        if (notificationId != null) {
            sb.append(",\"notificationId\":").append(notificationId);
        }
        sb.append("}");
        return sb.toString();
    }

    private @NonNull String escapeJson(String s) {
        if (s == null) return "";
        return s.replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\b", "\\b")
                .replace("\f", "\\f")
                .replace("\n", "\\n")
                .replace("\r", "\\r")
                .replace("\t", "\\t");
    }

}
