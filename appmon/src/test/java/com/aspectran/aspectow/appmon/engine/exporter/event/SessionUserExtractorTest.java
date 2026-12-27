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
package com.aspectran.aspectow.appmon.engine.exporter.event;

import com.aspectran.aspectow.appmon.common.support.SessionUserResolver;
import com.aspectran.aspectow.appmon.engine.config.EventInfo;
import com.aspectran.aspectow.appmon.engine.exporter.event.session.SessionEventReader;
import com.aspectran.core.adapter.DefaultSessionAdapter;
import com.aspectran.core.adapter.SessionAdapter;
import com.aspectran.core.component.session.DefaultSessionManager;
import com.aspectran.core.component.session.Session;
import com.aspectran.core.component.session.SessionAgent;
import com.aspectran.utils.apon.Parameters;
import com.aspectran.utils.apon.VariableParameters;
import org.jspecify.annotations.NonNull;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for {@link SessionUserExtractor}.
 */
class SessionUserExtractorTest {

    private DefaultSessionManager sessionManager;

    @BeforeEach
    void setUp() throws Exception {
        sessionManager = new DefaultSessionManager();
        sessionManager.initialize();
    }

    @AfterEach
    void tearDown() throws Exception {
        if (sessionManager != null) {
            sessionManager.destroy();
        }
    }

    @Test
    void testExtractNestedUsernameAttributeWithoutCreatingSession() {
        EventInfo eventInfo = new EventInfo();
        Parameters params = new VariableParameters();
        params.putValue(SessionEventReader.PARAMETER_USERNAME_ATTRIBUTE, "user.account.username");
        eventInfo.setParameters(params);

        SessionUserExtractor extractor = SessionUserExtractor.create(null, eventInfo, "jpetstore");
        assertTrue(SessionUserExtractor.hasExplicitUserConfig(eventInfo));

        SessionAgent agent = new SessionAgent(sessionManager);
        SessionAdapter adapter = new DefaultSessionAdapter(agent);

        // Must return null and never create a session when stateless
        assertNull(extractor.extractUsername(adapter));
        assertFalse(adapter.isValid());
        assertEquals(0, sessionManager.getStatistics().getNumberOfActives());

        // Populate nested attribute inside an active session
        adapter.setAttribute("user", new UserWrapper(new AccountInfo("j2ee")));
        assertEquals("j2ee", extractor.extractUsername(adapter));

        Session coreSession = sessionManager.getSession(adapter.getId());
        assertEquals("j2ee", extractor.extractUsername(coreSession));
    }

    @Test
    void testCustomSessionUserResolverAcrossAdapterAndCoreSession() {
        EventInfo resolverEvent = new EventInfo();
        Parameters resolverParams = new VariableParameters();
        resolverParams.putValue(SessionEventReader.PARAMETER_USER_RESOLVER, TestResolver.class.getName());
        resolverEvent.setParameters(resolverParams);

        SessionUserExtractor resolverExtractor = SessionUserExtractor.create(null, resolverEvent, "console");

        SessionAgent agent = new SessionAgent(sessionManager);
        SessionAdapter adapter = new DefaultSessionAdapter(agent);
        adapter.setAttribute("principal", "admin-user");

        assertEquals("console:admin-user", resolverExtractor.extractUsername(adapter));
        Session coreSession = sessionManager.getSession(adapter.getId());
        assertEquals("console:admin-user", resolverExtractor.extractUsername(coreSession));

        // Default fallback to SessionEventReader.USER_NAME when no explicit config is set
        EventInfo emptyEvent = new EventInfo();
        assertFalse(SessionUserExtractor.hasExplicitUserConfig(emptyEvent));
        SessionUserExtractor fallbackExtractor = SessionUserExtractor.create(null, emptyEvent, "console");
        adapter.setAttribute(SessionEventReader.USER_NAME, "fallback-user");
        assertEquals("fallback-user", fallbackExtractor.extractUsername(adapter));
    }

    public static class TestResolver implements SessionUserResolver {
        @Override
        public String resolveUsername(@NonNull String contextName, @NonNull SessionAdapter sessionAdapter) {
            String principal = sessionAdapter.getAttribute("principal");
            return (principal != null ? contextName + ":" + principal : null);
        }
    }

    public static class UserWrapper {
        private final AccountInfo account;

        UserWrapper(AccountInfo account) {
            this.account = account;
        }

        public AccountInfo getAccount() {
            return account;
        }
    }

    public static class AccountInfo {
        private final String username;

        AccountInfo(String username) {
            this.username = username;
        }

        public String getUsername() {
            return username;
        }
    }

}
