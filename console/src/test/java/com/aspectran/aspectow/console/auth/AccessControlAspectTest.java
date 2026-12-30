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
package com.aspectran.aspectow.console.auth;

import com.aspectran.aspectow.console.common.model.IpBindingMode;
import com.aspectran.core.activity.Translet;
import com.aspectran.core.adapter.SessionAdapter;
import com.aspectran.web.activity.response.RestResponse;
import com.aspectran.web.adapter.WebRequestAdapter;
import com.aspectran.web.support.http.HttpHeaders;
import com.aspectran.web.support.http.HttpStatus;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Proxy;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;

/**
 * Test cases for {@link AccessControlAspect}.
 *
 * <p>Created: 2026-12-30</p>
 */
class AccessControlAspectTest {

    @Test
    void testConcurrentSessionInvalidationOnIpBindingMismatch() {
        AccessControlAspect aspect = new AccessControlAspect(Optional.empty());

        UserInfo userInfo = new UserInfo();
        userInfo.setUsername("admin");
        userInfo.setLoginIp("10.0.0.1");
        userInfo.setIpBindingMode(IpBindingMode.STRICT.name());

        SessionAdapter sessionAdapter = (SessionAdapter)Proxy.newProxyInstance(
                SessionAdapter.class.getClassLoader(),
                new Class<?>[] { SessionAdapter.class },
                (proxy, method, args) -> switch (method.getName()) {
                    case "getAttribute" -> userInfo;
                    case "isValid" -> true;
                    case "removeAttribute", "invalidate" -> throw new IllegalStateException("Not valid for write");
                    default -> null;
                });

        AtomicReference<RestResponse> transformed = new AtomicReference<>();
        Translet translet = createTranslet(sessionAdapter, false, transformed);

        aspect.checkPermission(translet);

        assertNotNull(transformed.get());
        assertEquals(HttpStatus.FORBIDDEN.value(), transformed.get().getStatus());
    }

    @Test
    void testAlreadyInvalidSessionOnRead() {
        AccessControlAspect aspect = new AccessControlAspect(Optional.empty());

        SessionAdapter sessionAdapter = (SessionAdapter)Proxy.newProxyInstance(
                SessionAdapter.class.getClassLoader(),
                new Class<?>[] { SessionAdapter.class },
                (proxy, method, args) -> {
                    if ("getAttribute".equals(method.getName())) {
                        throw new IllegalStateException("Invalid for read");
                    }
                    return null;
                });

        AtomicReference<RestResponse> transformed = new AtomicReference<>();
        Translet translet = createTranslet(sessionAdapter, false, transformed);

        aspect.checkPermission(translet);

        assertNotNull(transformed.get());
        assertEquals(HttpStatus.FORBIDDEN.value(), transformed.get().getStatus());
    }

    @Test
    void testSkipsWhenResponseAlreadyReserved() {
        AccessControlAspect aspect = new AccessControlAspect(Optional.empty());
        AtomicBoolean sessionTouched = new AtomicBoolean(false);

        SessionAdapter sessionAdapter = (SessionAdapter)Proxy.newProxyInstance(
                SessionAdapter.class.getClassLoader(),
                new Class<?>[] { SessionAdapter.class },
                (proxy, method, args) -> {
                    sessionTouched.set(true);
                    return null;
                });

        AtomicReference<RestResponse> transformed = new AtomicReference<>();
        Translet translet = createTranslet(sessionAdapter, true, transformed);

        aspect.checkPermission(translet);

        assertFalse(sessionTouched.get());
        assertNull(transformed.get());
    }

    private Translet createTranslet(SessionAdapter sessionAdapter,
                                    boolean responseReserved,
                                    AtomicReference<RestResponse> transformed) {
        WebRequestAdapter requestAdapter = (WebRequestAdapter)Proxy.newProxyInstance(
                WebRequestAdapter.class.getClassLoader(),
                new Class<?>[] { WebRequestAdapter.class },
                (proxy, method, args) -> {
                    if ("getHeader".equals(method.getName()) && args != null && args.length == 1 &&
                            HttpHeaders.ACCEPT.equals(args[0])) {
                        return "application/json";
                    }
                    if ("isProxyAddressForwarding".equals(method.getName())) {
                        return false;
                    }
                    if ("getRemoteAddr".equals(method.getName())) {
                        return "10.0.0.2";
                    }
                    return null;
                });

        return (Translet)Proxy.newProxyInstance(
                Translet.class.getClassLoader(),
                new Class<?>[] { Translet.class },
                (proxy, method, args) -> switch (method.getName()) {
                    case "isResponseReserved" -> responseReserved;
                    case "getSessionAdapter" -> sessionAdapter;
                    case "getRequestAdapter" -> requestAdapter;
                    case "getRequestName" -> "/console/notification/stream";
                    case "transform" -> {
                        if (args != null && args.length == 1 && args[0] instanceof RestResponse resp) {
                            transformed.set(resp);
                        }
                        yield null;
                    }
                    default -> null;
                });
    }

}
