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
package com.aspectran.aspectow.node.management.components;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class ComponentUtilsTest {

    @Test
    void testMaskIfSensitiveMasksSensitiveKeys() {
        assertEquals("********", ComponentUtils.maskIfSensitive("db.password", "s3cr3t"));
        assertEquals("********", ComponentUtils.maskIfSensitive("app.secretKey", "abc"));
        assertEquals("********", ComponentUtils.maskIfSensitive("auth.token", "tok-123"));
        assertEquals("********", ComponentUtils.maskIfSensitive("auth.accessToken", "tok-123"));
        assertEquals("********", ComponentUtils.maskIfSensitive("api.apiKey", "key-123"));
        assertEquals("********", ComponentUtils.maskIfSensitive("oauth.client-secret", "sec-123"));
        assertEquals("********", ComponentUtils.maskIfSensitive("jwt.token.value", "tok-123"));
        assertEquals("********", ComponentUtils.maskIfSensitive("aspectow.tokenValiditySeconds.secret", "sec-123"));
    }

    @Test
    void testMaskIfSensitiveExcludesNonSensitiveSuffixes() {
        assertEquals("30d", ComponentUtils.maskIfSensitive(
                "aspectow.console.auth.rememberMe.tokenValiditySeconds", "30d"));
        assertEquals("3600", ComponentUtils.maskIfSensitive("jwt.token.expiration", "3600"));
        assertEquals("600", ComponentUtils.maskIfSensitive("jwt.tokenTTL", "600"));
        assertEquals("600", ComponentUtils.maskIfSensitive("jwt.token.TTL", "600"));
        assertEquals("1800", ComponentUtils.maskIfSensitive("auth.token_validity_seconds", "1800"));
        assertEquals("1800", ComponentUtils.maskIfSensitive("AUTH_TOKEN_VALIDITY_SECONDS", "1800"));
        assertEquals("86400", ComponentUtils.maskIfSensitive("auth.token.maxAge", "86400"));
        assertEquals("Authorization", ComponentUtils.maskIfSensitive("jwt.tokenHeader", "Authorization"));
        assertEquals("Bearer ", ComponentUtils.maskIfSensitive("jwt.tokenPrefix", "Bearer "));
        assertEquals("true", ComponentUtils.maskIfSensitive("oauth.token.enabled", "true"));
        assertEquals("8", ComponentUtils.maskIfSensitive("auth.password.minLength", "8"));
        assertEquals("https://auth.example.com/token", ComponentUtils.maskIfSensitive(
                "oauth.tokenEndpoint", "https://auth.example.com/token"));
    }

    @Test
    void testMaskIfSensitiveHandlesNulls() {
        assertNull(ComponentUtils.maskIfSensitive("db.password", null));
        assertEquals("val", ComponentUtils.maskIfSensitive(null, "val"));
    }

}
