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

import com.aspectran.core.activity.ActivityExecutor;
import com.aspectran.core.activity.InstantAction;
import com.aspectran.core.activity.InstantActivitySupport;
import com.aspectran.core.context.env.Environment;
import com.aspectran.mybatis.tx.SqlSessionTransactionTemplate;
import com.aspectran.mybatis.tx.TransactionDefinition;
import com.aspectran.mybatis.tx.TransactionPropagation;
import com.aspectran.utils.StringUtils;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

/**
 * Base support class for notification-related components.
 * Provides unified access to notification and Web Push configuration properties
 * via {@link InstantActivitySupport#getEnvironment()}.
 *
 * <p>Created: 2026-11-18</p>
 */
public abstract class NotificationSupport extends InstantActivitySupport {

    static final TransactionDefinition REQUIRES_NEW_READ_ONLY = TransactionDefinition.builder()
            .propagation(TransactionPropagation.REQUIRES_NEW)
            .readOnly(true)
            .build();

    public static final String NOTIFICATION_ENABLED_PROPERTY = "aspectow.console.notification.enabled";

    public static final String WEBPUSH_ENABLED_PROPERTY = "aspectow.console.notification.webPush.enabled";

    public static final String WEBPUSH_SUBJECT_PROPERTY = "aspectow.console.notification.webPush.subject";

    public static final String SSE_ENABLED_PROPERTY = "aspectow.console.notification.sse.enabled";

    public static final String DEFAULT_VAPID_SUBJECT = "mailto:admin@aspectran.com";

    private Boolean notificationEnabled;

    private Boolean webPushEnabled;

    private Boolean sseEnabled;

    private String webPushSubject;

    public void setNotificationEnabled(Boolean notificationEnabled) {
        this.notificationEnabled = notificationEnabled;
    }

    public void setWebPushEnabled(Boolean webPushEnabled) {
        this.webPushEnabled = webPushEnabled;
    }

    public void setWebPushSubject(String webPushSubject) {
        this.webPushSubject = webPushSubject;
    }

    public void setSseEnabled(Boolean sseEnabled) {
        this.sseEnabled = sseEnabled;
    }

    protected String getWebPushSubject() {
        if (webPushSubject != null && !webPushSubject.isBlank()) {
            return webPushSubject;
        }
        return getProperty(WEBPUSH_SUBJECT_PROPERTY, DEFAULT_VAPID_SUBJECT);
    }

    /**
     * Returns the logging group name derived from the injected {@code ActivityContext} name,
     * or {@code null} if the context has not been injected.
     * @return the context logging group name, or {@code null}
     */
    @Nullable
    protected String getLoggingGroup() {
        try {
            return getActivityContext().getName();
        } catch (IllegalStateException e) {
            return null;
        }
    }

    private String getProperty(String name, String defaultValue) {
        try {
            Environment environment = getEnvironment();
            String prop = environment.getProperty(name);
            return (prop != null && !prop.isBlank()) ? prop : defaultValue;
        } catch (Exception e) {
            return defaultValue;
        }
    }

    /**
     * Checks if the notification system is enabled in the current environment.
     * Requires explicit opt-in (enabled=true). Defaults to false.
     * @return true if explicitly enabled, false otherwise
     */
    public boolean isNotificationEnabled() {
        if (notificationEnabled != null) {
            return notificationEnabled;
        }
        return getBooleanProperty(NOTIFICATION_ENABLED_PROPERTY, false);
    }

    /**
     * Checks if external Web Push dispatching is enabled in the current environment.
     * Requires notification to be enabled and explicit opt-in (webPush.enabled=true). Defaults to false.
     * @return true if explicitly enabled, false otherwise
     */
    public boolean isWebPushEnabled() {
        if (webPushEnabled != null) {
            return isNotificationEnabled() && webPushEnabled;
        }
        return isNotificationEnabled() && getBooleanProperty(WEBPUSH_ENABLED_PROPERTY, false);
    }

    /**
     * Checks if optional foreground SSE notification streaming is enabled in the current environment.
     * Requires notification to be enabled. Defaults to true unless explicitly disabled.
     * @return true if enabled, false otherwise
     */
    public boolean isSseEnabled() {
        if (sseEnabled != null) {
            return isNotificationEnabled() && sseEnabled;
        }
        return isNotificationEnabled() && getBooleanProperty(SSE_ENABLED_PROPERTY, true);
    }

    private boolean getBooleanProperty(String name, boolean defaultValue) {
        try {
            Environment environment = getEnvironment();
            Object prop = environment.getProperty(name);
            if (prop instanceof Boolean bool) {
                return bool;
            }
            if (prop instanceof String str && StringUtils.hasText(str)) {
                return Boolean.parseBoolean(str.trim());
            }
            if (prop != null) {
                return Boolean.parseBoolean(prop.toString().trim());
            }
            return defaultValue;
        } catch (IllegalStateException e) {
            // ActivityContext has not been injected yet (e.g. standalone unit testing)
            return defaultValue;
        }
    }

    @Nullable
    static <T> T executeTransaction(@Nullable SqlSessionTransactionTemplate txTemplate,
                                    @NonNull TransactionDefinition definition,
                                    @NonNull ActivityExecutor fallbackExecutor,
                                    @NonNull InstantAction<T> action) {
        if (txTemplate != null) {
            return txTemplate.execute(definition, status -> action.execute());
        }
        return fallbackExecutor.execute(action);
    }

    static void executeTransactionWithoutResult(@Nullable SqlSessionTransactionTemplate txTemplate,
                                                @NonNull TransactionDefinition definition,
                                                @NonNull ActivityExecutor fallbackExecutor,
                                                @NonNull Runnable action) {
        if (txTemplate != null) {
            txTemplate.executeWithoutResult(definition, status -> action.run());
            return;
        }
        fallbackExecutor.execute(() -> {
            action.run();
            return null;
        });
    }

}
