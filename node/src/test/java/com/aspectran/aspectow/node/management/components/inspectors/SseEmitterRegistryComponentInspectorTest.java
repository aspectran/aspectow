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
import com.aspectran.aspectow.node.management.components.ComponentInspectorService;
import com.aspectran.core.context.ActivityContext;
import com.aspectran.core.service.CoreService;
import com.aspectran.core.service.CoreServiceHolder;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.net.URL;
import java.net.URLClassLoader;
import java.nio.charset.StandardCharsets;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SseEmitterRegistryComponentInspectorTest {

    public interface WebServiceLike extends CoreService {
        Object getSseEmitterRegistry();
    }

    public static class StubSseEmitterRegistry {
        private final WebServiceLike webService;
        private final int maxEmitters;

        StubSseEmitterRegistry(WebServiceLike webService, int maxEmitters) {
            this.webService = webService;
            this.maxEmitters = maxEmitters;
        }

        public WebServiceLike getWebService() {
            return webService;
        }

        public boolean isEnabled() {
            return true;
        }

        public int getMaxEmitters() {
            return maxEmitters;
        }

        public String getOverflowPolicy() {
            return "CLOSE_OLDEST";
        }

        public Long getDefaultTimeout() {
            return 30_000L;
        }

        public long getHeartbeatIntervalMillis() {
            return 15_000L;
        }

        public byte[] getHeartbeatFrame() {
            return ":keep-alive\n\n".getBytes(StandardCharsets.UTF_8);
        }

        public boolean isAsyncHeartbeat() {
            return true;
        }
    }

    @Test
    void testInspectDerivedWebServicesFromCoreServiceHolder() {
        CoreService rootDaemonService = (CoreService) Proxy.newProxyInstance(
                CoreService.class.getClassLoader(),
                new Class<?>[] { CoreService.class },
                (proxy, method, args) -> switch (method.getName()) {
                    case "equals" -> proxy == args[0];
                    case "hashCode" -> System.identityHashCode(proxy);
                    case "toString" -> "CoreServiceProxy[root]";
                    case "isWebService" -> false;
                    case "getServiceName" -> "root";
                    case "getContextName" -> "console";
                    default -> defaultValue(method.getReturnType());
                });

        ActivityContext context = (ActivityContext) Proxy.newProxyInstance(
                ActivityContext.class.getClassLoader(),
                new Class<?>[] { ActivityContext.class },
                (proxy, method, args) -> switch (method.getName()) {
                    case "equals" -> proxy == args[0];
                    case "hashCode" -> System.identityHashCode(proxy);
                    case "toString" -> "ActivityContextProxy[console]";
                    case "getMasterService" -> rootDaemonService;
                    case "getName" -> "console";
                    default -> defaultValue(method.getReturnType());
                });

        WebServiceLike webService1 = createWebServiceProxy(context, "tow.console", "console", 200);
        WebServiceLike webService2 = createWebServiceProxy(context, "tow.api", "console", 500);

        CoreServiceHolder.hold(webService1);
        CoreServiceHolder.hold(webService2);
        try {
            SseEmitterRegistryComponentInspector inspector = new SseEmitterRegistryComponentInspector();
            assertTrue(inspector.isAvailable(context));
            assertFalse(inspector.isRefreshable());

            ComponentDetails details = inspector.inspect(context);
            assertNotNull(details);
            assertEquals("sseEmitterRegistry", details.getId());
            assertEquals("SSE Emitter Registry", details.getDisplayName());
            assertEquals("Web", details.getCategory());
            assertEquals("bi-broadcast-pin", details.getIcon());
            assertFalse(details.isRefreshable());
            assertEquals(2, details.getItems().size());

            Map<String, Object> item1 = details.getItems().get(0);
            assertEquals("tow.console", item1.get("beanName"));
            assertEquals("tow.console", item1.get("serviceName"));
            assertEquals("console", item1.get("contextName"));
            assertEquals(Boolean.TRUE, item1.get("enabled"));
            assertEquals(200, item1.get("maxEmitters"));
            assertEquals("CLOSE_OLDEST", item1.get("overflowPolicy"));
            assertEquals(30_000L, item1.get("defaultTimeoutMillis"));
            assertEquals("30s", item1.get("defaultTimeoutFormatted"));
            assertEquals(15_000L, item1.get("heartbeatIntervalMillis"));
            assertEquals("15s", item1.get("heartbeatIntervalFormatted"));
            assertEquals("keep-alive", item1.get("heartbeatComment"));
            assertEquals(Boolean.TRUE, item1.get("asyncHeartbeat"));
            assertNull(item1.get("activeEmitters"));
            assertNull(item1.get("emitters"));

            Map<String, Object> item2 = details.getItems().get(1);
            assertEquals("tow.api", item2.get("beanName"));
            assertEquals("tow.api", item2.get("serviceName"));
            assertEquals(500, item2.get("maxEmitters"));

            ComponentInspectorService service = new ComponentInspectorService();
            ComponentDetails viaService = service.inspect(context, "sseEmitterRegistry");
            assertNotNull(viaService);
            assertFalse(viaService.isRefreshable());
            assertEquals(2, viaService.getItems().size());
        } finally {
            CoreServiceHolder.release(webService2);
            CoreServiceHolder.release(webService1);
        }
    }

    @Test
    void testUnavailableWhenNoSseRegistry() {
        ActivityContext emptyContext = (ActivityContext) Proxy.newProxyInstance(
                ActivityContext.class.getClassLoader(),
                new Class<?>[] { ActivityContext.class },
                (proxy, method, args) -> switch (method.getName()) {
                    case "equals" -> proxy == args[0];
                    case "hashCode" -> System.identityHashCode(proxy);
                    case "toString" -> "ActivityContextProxy[empty]";
                    default -> defaultValue(method.getReturnType());
                });

        SseEmitterRegistryComponentInspector inspector = new SseEmitterRegistryComponentInspector();
        assertFalse(inspector.isAvailable(emptyContext));
    }

    private WebServiceLike createWebServiceProxy(
            ActivityContext context,
            String serviceName,
            String contextName,
            int maxEmitters) {
        ClassLoader isolatedLoader = new URLClassLoader(new URL[0], WebServiceLike.class.getClassLoader());
        final StubSseEmitterRegistry[] holder = new StubSseEmitterRegistry[1];
        WebServiceLike proxy = (WebServiceLike) Proxy.newProxyInstance(
                WebServiceLike.class.getClassLoader(),
                new Class<?>[] { WebServiceLike.class },
                (p, method, args) -> switch (method.getName()) {
                    case "equals" -> p == args[0];
                    case "hashCode" -> System.identityHashCode(p);
                    case "toString" -> "WebServiceProxy[" + serviceName + "]";
                    case "isWebService" -> true;
                    case "getActivityContext" -> context;
                    case "getServiceClassLoader" -> isolatedLoader;
                    case "getSseEmitterRegistry" -> holder[0];
                    case "getServiceName" -> serviceName;
                    case "getContextName" -> contextName;
                    default -> defaultValue(method.getReturnType());
                });
        holder[0] = new StubSseEmitterRegistry(proxy, maxEmitters);
        return proxy;
    }

    private static Object defaultValue(Class<?> returnType) {
        if (!returnType.isPrimitive()) {
            return null;
        }
        if (returnType == boolean.class) {
            return false;
        }
        if (returnType == int.class) {
            return 0;
        }
        if (returnType == long.class) {
            return 0L;
        }
        if (returnType == double.class) {
            return 0.0d;
        }
        if (returnType == float.class) {
            return 0.0f;
        }
        if (returnType == short.class) {
            return (short) 0;
        }
        if (returnType == byte.class) {
            return (byte) 0;
        }
        if (returnType == char.class) {
            return '\0';
        }
        return null;
    }

}
