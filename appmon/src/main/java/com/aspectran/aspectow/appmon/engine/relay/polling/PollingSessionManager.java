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
package com.aspectran.aspectow.appmon.engine.relay.polling;

import com.aspectran.aspectow.appmon.engine.config.PollingConfig;
import com.aspectran.aspectow.appmon.engine.manager.AppMonManager;
import com.aspectran.aspectow.appmon.engine.relay.MessageRelayManager;
import com.aspectran.aspectow.appmon.engine.relay.RelaySession;
import com.aspectran.aspectow.node.manager.NodeMessageProtocol;
import com.aspectran.core.activity.Translet;
import com.aspectran.core.component.AbstractComponent;
import com.aspectran.core.component.session.SessionIdGenerator;
import com.aspectran.utils.CopyOnWriteMap;
import com.aspectran.utils.scheduling.ScheduledExecutorScheduler;
import com.aspectran.utils.scheduling.Scheduler;
import com.aspectran.web.support.http.Cookie;
import com.aspectran.web.support.util.CookieGenerator;
import com.aspectran.web.support.util.WebUtils;
import org.jspecify.annotations.NonNull;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * Manages {@link PollingRelaySession} apps for the polling export service.
 * It handles session creation, retrieval, and expiration, as well as managing a broadcast message buffer.
 *
 * <p>Created: 2020. 12. 24.</p>
 */
public class PollingSessionManager extends AbstractComponent {

    private static final String SESSION_ID_COOKIE_PREFIX = "APPMON_PSID";

    private final CookieGenerator sessionIdCookieGenerator;

    private final SessionIdGenerator sessionIdGenerator = new SessionIdGenerator();

    private final Scheduler scheduler = new ScheduledExecutorScheduler("PSM-Scheduler(appmon)", true);

    private final Map<String, PollingRelaySession> sessions = new CopyOnWriteMap<>();

    private final MessageRelayManager messageRelayManager;

    private final PollingConfig pollingConfig;

    private final BroadcastMessageBuffer broadcastMessageBuffer;

    /**
     * Instantiates a new PollingSessionManager.
     * @param appMonManager the main application manager
     */
    public PollingSessionManager(@NonNull AppMonManager appMonManager) {
        String cookieName = NodeMessageProtocol.getPollingSessionCookieName(
                SESSION_ID_COOKIE_PREFIX, appMonManager.getNodeId());
        this.sessionIdCookieGenerator = new CookieGenerator(cookieName);
        this.sessionIdCookieGenerator.setCookieHttpOnly(true);
        this.messageRelayManager = appMonManager.getMessageRelayManager();
        this.pollingConfig = appMonManager.getPollingConfig();
        this.broadcastMessageBuffer = new BroadcastMessageBuffer();
    }

    public PollingRelaySession getSession(String sessionId) {
        return sessions.get(sessionId);
    }

    /**
     * Creates a new polling session or retrieves an existing one.
     * @param translet the current translet
     * @param appIds the IDs of the apps to subscribe to
     * @return a new or existing {@link PollingRelaySession}
     */
    public PollingRelaySession createSession(@NonNull Translet translet, String[] appIds) {
        int pollingInterval = pollingConfig.getPollingInterval();
        int sessionTimeout = pollingConfig.getSessionTimeout();
        if (pollingInterval > 0 && sessionTimeout <= 0) {
            sessionTimeout = pollingInterval * 2;
        }

        String sessionId = getSessionId(translet, true);
        PollingRelaySession existingSession = sessions.get(sessionId);
        if (existingSession != null) {
            existingSession.access(false);
            existingSession.setSessionTimeout(sessionTimeout);
            existingSession.setPollingInterval(pollingInterval);
            return existingSession;
        } else {
            PollingRelaySession newSession = new PollingRelaySession(sessionId, this);
            newSession.setSessionTimeout(sessionTimeout);
            newSession.setPollingInterval(pollingInterval);
            newSession.setSubscribedApps(appIds);
            existingSession = sessions.put(sessionId, newSession);
            if (existingSession != null) {
                return existingSession;
            } else {
                newSession.access(true);
                return newSession;
            }
        }
    }

    /**
     * Gets the polling session associated with the current request.
     * @param translet the current translet
     * @return the {@link PollingRelaySession}, or {@code null} if not found
     */
    public PollingRelaySession getSession(@NonNull Translet translet) {
        String sessionId = getSessionId(translet, false);
        if (sessionId == null) {
            return null;
        }
        PollingRelaySession serviceSession = sessions.get(sessionId);
        if (serviceSession != null) {
            serviceSession.access(false);
            return serviceSession;
        } else {
            return null;
        }
    }

    private String getSessionId(@NonNull Translet translet, boolean create) {
        String cookieName = sessionIdCookieGenerator.getCookieName();
        Cookie cookie = WebUtils.getCookie(translet, cookieName);
        String sessionId = null;
        if (cookie != null) {
            sessionId = cookie.getValue();
        }
        if (sessionId == null && create) {
            sessionId = sessionIdGenerator.createSessionId();
            sessionIdCookieGenerator.addCookie(translet.getResponseAdapter(), sessionId);
        }
        return sessionId;
    }

    /**
     * Pushes a message to the central buffer to be pulled by clients.
     * @param message the message to push
     */
    public void push(String message) {
        if (!sessions.isEmpty()) {
            broadcastMessageBuffer.push(message);
        }
    }

    public void push(RelaySession relaySession, String message) {
        if (relaySession instanceof PollingRelaySession pollingRelaySession) {
            pollingRelaySession.push(message);
        }
    }

    /**
     * Pulls new messages from the buffer for a specific session.
     * @param session the session pulling the messages
     * @return an array of new messages, or {@code null} if there are no new messages
     */
    public String[] pull(PollingRelaySession session) {
        String[] bMessages = broadcastMessageBuffer.pop(session);
        List<String> pMessages = session.popMessages();
        if (bMessages == null && pMessages == null) {
            return null;
        }
        if (bMessages != null && bMessages.length > 0) {
            shrinkBuffer();
        }
        if (bMessages != null && pMessages != null) {
            String[] messages = new String[bMessages.length + pMessages.size()];
            System.arraycopy(bMessages, 0, messages, 0, bMessages.length);
            for (int i = 0; i < pMessages.size(); i++) {
                messages[bMessages.length + i] = pMessages.get(i);
            }
            return messages;
        } else if (bMessages != null) {
            return bMessages;
        } else {
            return pMessages.toArray(new String[0]);
        }
    }

    private void shrinkBuffer() {
        int minLineIndex = getMinLineIndex();
        if (minLineIndex > -1) {
            broadcastMessageBuffer.shrink(minLineIndex);
        }
    }

    private int getMinLineIndex() {
        int minLineIndex = -1;
        for (PollingRelaySession session : sessions.values()) {
            if (minLineIndex == -1) {
                minLineIndex = session.getLastLineIndex();
            } else if (session.getLastLineIndex() < minLineIndex) {
                minLineIndex = session.getLastLineIndex();
            }
        }
        return minLineIndex;
    }

    /**
     * Scavenges for and removes expired sessions.
     */
    protected void scavenge() {
        if (!sessions.isEmpty()) {
            List<PollingRelaySession> expiredSessions = null;
            for (PollingRelaySession session : sessions.values()) {
                if (session.isExpired()) {
                    if (expiredSessions == null) {
                        expiredSessions = new ArrayList<>();
                    }
                    expiredSessions.add(session);
                }
            }
            if (expiredSessions != null) {
                for (PollingRelaySession session : expiredSessions) {
                    sessions.remove(session.getId());
                    messageRelayManager.unregisterSession(session.getId());
                    messageRelayManager.unsubscribe(session);
                    session.destroy();
                }
            }
            if (sessions.isEmpty()) {
                broadcastMessageBuffer.clear();
            } else {
                shrinkBuffer();
            }
        }
    }

    protected Scheduler getScheduler() {
        return scheduler;
    }

    @Override
    protected void doInitialize() throws Exception {
        scheduler.start();
    }

    @Override
    protected void doDestroy() throws Exception {
        scheduler.stop();
        broadcastMessageBuffer.clear();
    }

}
