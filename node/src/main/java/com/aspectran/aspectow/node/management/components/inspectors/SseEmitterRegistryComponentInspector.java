/*
 * Copyright (c) 2026-present The Aspectran Project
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
package com.aspectran.aspectow.node.management.components.inspectors;

import com.aspectran.aspectow.node.management.components.ComponentDetails;
import com.aspectran.aspectow.node.management.components.ComponentInspector;
import com.aspectran.aspectow.node.management.components.ComponentUtils;
import com.aspectran.core.context.ActivityContext;
import com.aspectran.core.service.CoreService;
import com.aspectran.core.service.CoreServiceHolder;
import com.aspectran.utils.DurationUtils;
import com.aspectran.utils.StringUtils;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Inspector that extracts specification and configuration of
 * {@code SseEmitterRegistry} components owned by each {@code WebService}
 * associated with the target {@link ActivityContext}.
 *
 * <p>Created: 2026-12-15</p>
 */
public class SseEmitterRegistryComponentInspector implements ComponentInspector {

    @Override
    @NonNull
    public String getId() {
        return "sseEmitterRegistry";
    }

    @Override
    @NonNull
    public String getDisplayName() {
        return "SSE Emitter Registry";
    }

    @Override
    @NonNull
    public String getCategory() {
        return "Web";
    }

    @Override
    @NonNull
    public String getIcon() {
        return "bi-broadcast-pin";
    }

    @NonNull
    private List<CoreService> findWebServices(@NonNull ActivityContext context) {
        List<CoreService> webServices = new ArrayList<>();
        for (CoreService service : CoreServiceHolder.getAllServices()) {
            if (service != null && service.isWebService() && service.getActivityContext() == context) {
                if (!containsInstance(webServices, service)) {
                    webServices.add(service);
                }
            }
        }
        CoreService masterService = context.getMasterService();
        if (masterService != null && masterService.isWebService() && !containsInstance(webServices, masterService)) {
            webServices.add(masterService);
        }
        return webServices;
    }

    @Override
    public boolean isAvailable(@NonNull ActivityContext context) {
        for (CoreService webService : findWebServices(context)) {
            if (ComponentUtils.invokeObject(webService, "getSseEmitterRegistry") != null) {
                return true;
            }
        }
        return false;
    }

    @Override
    @Nullable
    public ComponentDetails inspect(@NonNull ActivityContext context) {
        List<Map<String, Object>> items = new ArrayList<>();
        List<Object> inspectedInstances = new ArrayList<>();

        for (CoreService webService : findWebServices(context)) {
            Object sseRegistry = ComponentUtils.invokeObject(webService, "getSseEmitterRegistry");
            if (sseRegistry != null && !containsInstance(inspectedInstances, sseRegistry)) {
                String label = resolveRegistryLabel(webService, context);
                items.add(extractRegistryInfo(label, sseRegistry, webService, context));
                inspectedInstances.add(sseRegistry);
            }
        }

        if (items.isEmpty()) {
            return null;
        }

        return new ComponentDetails()
                .setId(getId())
                .setDisplayName(getDisplayName())
                .setCategory(getCategory())
                .setIcon(getIcon())
                .setDescription("Server-Sent Events (SSE) Registry Capacity, Overflow Policy, Timeout, and Heartbeat Configuration")
                .setItems(items);
    }

    @NonNull
    private String resolveRegistryLabel(@NonNull CoreService webService, @NonNull ActivityContext context) {
        String serviceName = webService.getServiceName();
        if (StringUtils.hasText(serviceName)) {
            return serviceName;
        }
        String contextName = webService.getContextName();
        if (StringUtils.hasText(contextName)) {
            return contextName;
        }
        if (StringUtils.hasText(context.getName())) {
            return context.getName();
        }
        return "sseEmitterRegistry";
    }

    @NonNull
    private Map<String, Object> extractRegistryInfo(
            @NonNull String beanName,
            @NonNull Object sseRegistry,
            @NonNull CoreService webService,
            @NonNull ActivityContext context) {
        Map<String, Object> info = new LinkedHashMap<>();
        Class<?> clazz = sseRegistry.getClass();

        info.put("beanName", beanName);
        info.put("className", clazz.getName());
        info.put("simpleClassName", clazz.getSimpleName());

        String serviceName = webService.getServiceName();
        if (StringUtils.hasText(serviceName)) {
            info.put("serviceName", serviceName);
        }

        String contextName = resolveContextName(webService, context);
        if (contextName != null) {
            info.put("contextName", contextName);
        }

        Boolean enabled = ComponentUtils.invokeBoolean(sseRegistry, "isEnabled");
        info.put("enabled", enabled != null ? enabled : Boolean.TRUE);

        Number maxEmittersNum = ComponentUtils.invokeNumber(sseRegistry, "getMaxEmitters");
        int maxEmitters = (maxEmittersNum != null ? maxEmittersNum.intValue() : 0);
        info.put("maxEmitters", maxEmitters);

        Object overflowPolicy = ComponentUtils.invokeObject(sseRegistry, "getOverflowPolicy");
        info.put("overflowPolicy", overflowPolicy != null ? overflowPolicy.toString() : "REJECT");

        Number defaultTimeoutNum = ComponentUtils.invokeNumber(sseRegistry, "getDefaultTimeout");
        Long defaultTimeout = (defaultTimeoutNum != null ? defaultTimeoutNum.longValue() : null);
        info.put("defaultTimeoutMillis", defaultTimeout);
        info.put("defaultTimeoutFormatted", formatTimeout(defaultTimeout));

        Number heartbeatIntervalNum = ComponentUtils.invokeNumber(sseRegistry, "getHeartbeatIntervalMillis");
        long heartbeatIntervalMillis = (heartbeatIntervalNum != null ? heartbeatIntervalNum.longValue() : 0L);
        info.put("heartbeatIntervalMillis", heartbeatIntervalMillis);
        info.put("heartbeatIntervalFormatted",
                heartbeatIntervalMillis > 0L ? DurationUtils.toHumanReadableMillis(heartbeatIntervalMillis) : "Disabled");

        info.put("heartbeatComment", extractHeartbeatComment(sseRegistry));

        Boolean asyncHeartbeat = ComponentUtils.invokeBoolean(sseRegistry, "isAsyncHeartbeat");
        info.put("asyncHeartbeat", asyncHeartbeat != null ? asyncHeartbeat : Boolean.FALSE);

        return info;
    }

    @Nullable
    private String extractHeartbeatComment(@NonNull Object sseRegistry) {
        Object frameObj = ComponentUtils.invokeObject(sseRegistry, "getHeartbeatFrame");
        if (frameObj instanceof byte[] frameBytes) {
            String raw = new String(frameBytes, StandardCharsets.UTF_8);
            if (raw.startsWith(":")) {
                raw = raw.substring(1);
            }
            while (raw.endsWith("\n") || raw.endsWith("\r")) {
                raw = raw.substring(0, raw.length() - 1);
            }
            return raw;
        }
        return null;
    }

    @Nullable
    private String resolveContextName(@NonNull CoreService webService, @NonNull ActivityContext context) {
        String wsContextName = webService.getContextName();
        if (StringUtils.hasText(wsContextName)) {
            return wsContextName;
        }
        String name = context.getName();
        if (StringUtils.hasText(name)) {
            return name;
        }
        if (context.getMasterService() != null) {
            name = context.getMasterService().getContextName();
            if (StringUtils.hasText(name)) {
                return name;
            }
        }
        return null;
    }

    @NonNull
    private String formatTimeout(@Nullable Long timeoutMillis) {
        if (timeoutMillis == null) {
            return "Server Default";
        }
        if (timeoutMillis <= 0L) {
            return "No Timeout";
        }
        return DurationUtils.toHumanReadableMillis(timeoutMillis);
    }

    private boolean containsInstance(@NonNull List<?> list, Object target) {
        for (Object item : list) {
            if (item == target) {
                return true;
            }
        }
        return false;
    }

}
