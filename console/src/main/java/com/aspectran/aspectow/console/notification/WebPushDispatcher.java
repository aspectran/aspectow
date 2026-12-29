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
import com.aspectran.aspectow.console.common.model.PushSubscription;
import com.aspectran.core.activity.ActivityExecutor;
import com.aspectran.mybatis.tx.SqlSessionTransactionTemplate;
import com.aspectran.mybatis.tx.TransactionDefinition;
import com.aspectran.utils.logging.LoggingGroupHelper;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

/**
 * Handles Web Push payload formatting, asynchronous dispatching, and
 * subscription lifecycle updates (last-active tracking and expired endpoint cleanup).
 *
 * <p>Created: 2026-12-10</p>
 */
class WebPushDispatcher {

    private static final Logger logger = LoggerFactory.getLogger(WebPushDispatcher.class);

    private final NotificationMapper notificationMapper;
    private final WebPushManager webPushManager;
    private final @Nullable SqlSessionTransactionTemplate txTemplate;
    private final ActivityExecutor fallbackExecutor;
    @Nullable
    private final Supplier<String> loggingGroupSupplier;
    private final ExecutorService executor;

    WebPushDispatcher(@NonNull NotificationMapper notificationMapper,
                      @Nullable WebPushManager webPushManager,
                      @Nullable SqlSessionTransactionTemplate txTemplate,
                      @NonNull ActivityExecutor fallbackExecutor) {
        this(notificationMapper, webPushManager, txTemplate, fallbackExecutor, null);
    }

    WebPushDispatcher(@NonNull NotificationMapper notificationMapper,
                      @Nullable WebPushManager webPushManager,
                      @Nullable SqlSessionTransactionTemplate txTemplate,
                      @NonNull ActivityExecutor fallbackExecutor,
                      @Nullable Supplier<String> loggingGroupSupplier) {
        this.notificationMapper = notificationMapper;
        this.webPushManager = webPushManager;
        this.txTemplate = txTemplate;
        this.fallbackExecutor = fallbackExecutor;
        this.loggingGroupSupplier = loggingGroupSupplier;
        this.executor = Executors.newFixedThreadPool(4, r -> {
            Thread t = new Thread(r, "WebPushDispatcher");
            t.setDaemon(true);
            return t;
        });
    }

    void submit(@NonNull Runnable task) {
        executor.submit(wrapWithLoggingGroup(task));
    }

    void shutdown() {
        executor.shutdown();
        try {
            if (!executor.awaitTermination(3, TimeUnit.SECONDS)) {
                executor.shutdownNow();
            }
        } catch (InterruptedException e) {
            executor.shutdownNow();
            Thread.currentThread().interrupt();
        }
    }

    /**
     * Dispatches push notifications asynchronously to the given subscriptions.
     */
    void dispatchAsync(@NonNull List<PushSubscription> subscriptions,
                       @NonNull Map<Long, Long> notificationIdsByUser,
                       String title, String message, String targetUrl, String tag) {
        if (webPushManager == null || subscriptions.isEmpty()) {
            return;
        }
        executor.submit(wrapWithLoggingGroup(
                () -> sendToSubscriptions(subscriptions, notificationIdsByUser, title, message, targetUrl, tag)));
    }

    @NonNull
    private Runnable wrapWithLoggingGroup(@NonNull Runnable task) {
        String callerGroup = LoggingGroupHelper.get();
        String targetGroup = (callerGroup != null ? callerGroup :
                (loggingGroupSupplier != null ? loggingGroupSupplier.get() : null));
        if (targetGroup == null) {
            return task;
        }
        return () -> {
            try (LoggingGroupHelper.Scope ignored = LoggingGroupHelper.scope(targetGroup)) {
                task.run();
            }
        };
    }

    /**
     * Sends push notifications to all target subscriptions and updates their status in DB.
     *
     * @return number of successfully delivered push notifications
     */
    int sendToSubscriptions(@NonNull List<PushSubscription> subscriptions,
                            @NonNull Map<Long, Long> notificationIdsByUser,
                            String title, String message, String targetUrl, String tag) {
        if (webPushManager == null || subscriptions.isEmpty()) {
            return 0;
        }

        Map<Long, Long> unreadCounts = fetchUnreadCounts(subscriptions);
        Map<Long, String> payloadByUser = new HashMap<>();
        List<String> successEndpoints = new ArrayList<>();
        List<String> expiredEndpoints = new ArrayList<>();

        for (PushSubscription sub : subscriptions) {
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

        updateSubscriptionStatuses(successEndpoints, expiredEndpoints);
        return successEndpoints.size();
    }

    /**
     * Sends a push notification to a single subscription.
     *
     * @return 1 if delivered, -1 if the subscription was expired/invalid and removed, 0 otherwise
     */
    int sendToSubscription(@NonNull PushSubscription subscription,
                           Long notificationId,
                           String title, String message, String targetUrl, String tag) {
        if (webPushManager == null) {
            return 0;
        }
        Long unreadCount = null;
        if (subscription.getUserId() != null) {
            try {
                unreadCount = NotificationSupport.executeTransaction(
                        txTemplate, NotificationSupport.REQUIRES_NEW_READ_ONLY, fallbackExecutor,
                        () -> notificationMapper.getUnreadNotificationCount(subscription.getUserId()));
            } catch (Exception ignored) {
            }
        }
        String payload = buildPayloadJson(title, message, targetUrl, tag, unreadCount, notificationId);
        try {
            int status = webPushManager.sendPushNotification(subscription, payload);
            if (status >= 200 && status < 300) {
                Instant now = Instant.now();
                NotificationSupport.executeTransactionWithoutResult(
                        txTemplate, TransactionDefinition.requiresNew(), fallbackExecutor,
                        () -> notificationMapper.updatePushSubscriptionLastActive(subscription.getEndpoint(), now));
                return 1;
            } else if (status == 401 || status == 404 || status == 410) {
                logger.info("Subscription {} is expired/invalid (status: {}), removing...",
                        subscription.getSubscriptionId(), status);
                NotificationSupport.executeTransactionWithoutResult(
                        txTemplate, TransactionDefinition.requiresNew(), fallbackExecutor,
                        () -> notificationMapper.deletePushSubscriptionByEndpoint(subscription.getEndpoint()));
                return -1;
            }
        } catch (Exception e) {
            logger.warn("Failed to dispatch push to subscription {}: {}",
                    subscription.getSubscriptionId(), e.getMessage());
        }
        return 0;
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
            Map<Long, Long> counts = NotificationSupport.executeTransaction(
                    txTemplate, NotificationSupport.REQUIRES_NEW_READ_ONLY, fallbackExecutor,
                    () -> {
                        Map<Long, Long> map = new HashMap<>();
                        for (Long uid : userIds) {
                            map.put(uid, notificationMapper.getUnreadNotificationCount(uid));
                        }
                        return map;
                    });
            return (counts != null ? counts : Collections.emptyMap());
        } catch (Exception e) {
            logger.warn("Failed to query unread notification counts for push payloads: {}", e.getMessage());
            return Collections.emptyMap();
        }
    }

    private void updateSubscriptionStatuses(@NonNull List<String> successEndpoints,
                                            @NonNull List<String> expiredEndpoints) {
        if (successEndpoints.isEmpty() && expiredEndpoints.isEmpty()) {
            return;
        }
        NotificationSupport.executeTransactionWithoutResult(
                txTemplate, TransactionDefinition.requiresNew(), fallbackExecutor,
                () -> {
                    Instant now = Instant.now();
                    for (String ep : successEndpoints) {
                        try {
                            notificationMapper.updatePushSubscriptionLastActive(ep, now);
                        } catch (Exception ignored) {
                        }
                    }
                    for (String ep : expiredEndpoints) {
                        try {
                            logger.info("Removing invalid/expired push subscription endpoint: {}", ep);
                            notificationMapper.deletePushSubscriptionByEndpoint(ep);
                        } catch (Exception ignored) {
                        }
                    }
                });
    }

    static @NonNull String buildPayloadJson(String title, String body, String targetUrl, String tag,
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

    private static @NonNull String escapeJson(String s) {
        if (s == null) {
            return "";
        }
        return s.replace("\\", "\\\\")
                .replace("\"", "\\\"")
                .replace("\b", "\\b")
                .replace("\f", "\\f")
                .replace("\n", "\\n")
                .replace("\r", "\\r")
                .replace("\t", "\\t");
    }

}
