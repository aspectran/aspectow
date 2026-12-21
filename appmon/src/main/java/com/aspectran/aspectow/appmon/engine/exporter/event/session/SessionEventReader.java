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
package com.aspectran.aspectow.appmon.engine.exporter.event.session;

import com.aspectran.aspectow.appmon.common.listener.UserTrackingListener;
import com.aspectran.aspectow.appmon.common.support.IPCountryResolver;
import com.aspectran.aspectow.appmon.common.support.SessionUserResolver;
import com.aspectran.aspectow.appmon.engine.config.EventInfo;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterManager;
import com.aspectran.aspectow.appmon.engine.exporter.event.AbstractEventReader;
import com.aspectran.aspectow.appmon.engine.persist.counter.EventCount;
import com.aspectran.core.component.session.Session;
import com.aspectran.core.component.session.SessionListener;
import com.aspectran.core.component.session.SessionManager;
import com.aspectran.core.component.session.SessionManagerProvider;
import com.aspectran.core.component.session.SessionSnapshot;
import com.aspectran.core.component.session.SessionStatistics;
import com.aspectran.core.context.ActivityContext;
import com.aspectran.utils.BeanUtils;
import com.aspectran.utils.ClassUtils;
import com.aspectran.utils.StringUtils;
import com.aspectran.utils.apon.Parameters;
import com.aspectran.utils.json.JsonBuilder;
import com.aspectran.utils.json.JsonString;
import com.aspectran.utils.lifecycle.LifeCycle;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Reads session statistics and events from a {@link SessionManager}.
 * It registers a {@link SessionListener} to receive real-time session lifecycle events.
 *
 * <p>Created: 2020. 12. 24.</p>
 */
public class SessionEventReader extends AbstractEventReader {

    private static final Logger logger = LoggerFactory.getLogger(SessionEventReader.class);

    public static final String PARAMETER_USERNAME_ATTRIBUTE = "usernameAttribute";
    public static final String PARAMETER_USER_RESOLVER = "userResolver";

    public static final String USER_NAME = "user.name";
    public static final String USER_IP_ADDRESS = "user.ipAddress";
    public static final String USER_COUNTRY_CODE = "user.countryCode";
    public static final String USER_ACTIVITY_COUNT = "user.activityCount";

    private static final long ACTIVE_USERS_CACHE_TTL = 3000L; // 3 seconds

    private static final Map<String, UserTrackingListener> registeredTrackingListeners = new ConcurrentHashMap<>();

    private String serverId;

    private String contextName;

    private SessionUserResolver userResolver;

    private String usernameAttribute;

    private String rootAttributeName;

    private String nestedPropertyPath;

    private LifeCycle serverLifeCycle;

    private LifeCycle.Listener serverLifeCycleListener;

    private SessionManager sessionManager;

    private SessionEventReadingListener sessionListener;

    private UserTrackingListener userTrackingListener;

    private volatile boolean changed;

    private volatile long cachedActiveUsers;

    private volatile long lastCalculatedTime;

    private final AtomicBoolean calculatingActiveUsers = new AtomicBoolean();

    /**
     * Instantiates a new SessionEventReader.
     * @param exporterManager the exporter manager
     * @param eventInfo the event configuration
     * @param eventCount the event counter
     */
    public SessionEventReader(
            @NonNull ExporterManager exporterManager,
            @NonNull EventInfo eventInfo,
            @NonNull EventCount eventCount) {
        super(exporterManager, eventInfo, eventCount);
    }

    @Override
    public void init() throws Exception {
        String[] arr = StringUtils.divide(getEventInfo().getTarget(), "/");
        serverId = arr[0];
        contextName = (arr[1] != null ? arr[1] : "");

        SessionManagerProvider server = (serverId != null ? getExporterManager().getBean(serverId) : null);
        if (server instanceof LifeCycle lifeCycle) {
            this.serverLifeCycle = lifeCycle;
            if (lifeCycle.isStarted()) {
                setupSessionManager(server);
            } else {
                this.serverLifeCycleListener = new LifeCycle.Listener() {
                    @Override
                    public void lifeCycleStarted(LifeCycle event) {
                        synchronized (SessionEventReader.this) {
                            setupSessionManager(server);
                            if (sessionListener != null) {
                                if (sessionManager != null) {
                                    try {
                                        sessionManager.addSessionListener(sessionListener);
                                    } catch (Exception e) {
                                        logger.warn("Failed to register SessionEventReadingListener on server start", e);
                                    }
                                } else {
                                    sessionListener = null;
                                    changed = false;
                                }
                            }
                        }
                    }

                    @Override
                    public void lifeCycleStopped(LifeCycle event) {
                        synchronized (SessionEventReader.this) {
                            sessionManager = null;
                        }
                    }
                };
                lifeCycle.addLifeCycleListener(serverLifeCycleListener);
            }
        } else if (server != null) {
            setupSessionManager(server);
        }

        if (getEventInfo().hasParameters()) {
            Parameters params = getEventInfo().getParameters();
            String userResolverParam = params.getString(PARAMETER_USER_RESOLVER);
            if (StringUtils.hasText(userResolverParam)) {
                if (getExporterManager().containsBean(userResolverParam)) {
                    userResolver = getExporterManager().getBean(userResolverParam);
                } else {
                    Class<?> resolverType = ClassUtils.classForName(userResolverParam);
                    userResolver = (SessionUserResolver)ClassUtils.createInstance(resolverType);
                }
            } else if (getExporterManager().containsBean(SessionUserResolver.class)) {
                userResolver = getExporterManager().getBean(SessionUserResolver.class);
            }

            usernameAttribute = params.getString(PARAMETER_USERNAME_ATTRIBUTE);
            if (StringUtils.hasText(usernameAttribute)) {
                int dotIdx = usernameAttribute.indexOf('.');
                if (dotIdx > 0) {
                    rootAttributeName = usernameAttribute.substring(0, dotIdx);
                    nestedPropertyPath = usernameAttribute.substring(dotIdx + 1);
                } else {
                    rootAttributeName = usernameAttribute;
                    nestedPropertyPath = null;
                }
            } else {
                rootAttributeName = USER_NAME;
                nestedPropertyPath = null;
            }
        } else {
            if (getExporterManager().containsBean(SessionUserResolver.class)) {
                userResolver = getExporterManager().getBean(SessionUserResolver.class);
            }
            rootAttributeName = USER_NAME;
            nestedPropertyPath = null;
        }
    }

    private void setupSessionManager(@NonNull SessionManagerProvider server) {
        try {
            SessionManager sm = (StringUtils.hasLength(contextName) ?
                    server.getSessionManager(contextName) : server.getSessionManager());
            if (sm != null) {
                this.sessionManager = sm;
                registerUserTrackingListener(sm);
            } else {
                logger.warn("No session manager found for '{}'; session event monitoring is disabled",
                        getEventInfo().getTarget());
            }
        } catch (Exception e) {
            logger.warn("Cannot resolve session manager with {}", getEventInfo().getTarget(), e);
        }
    }

    private void registerUserTrackingListener(@NonNull SessionManager sm) {
        String targetKey = serverId + "/" + contextName;
        ActivityContext currentContext = getExporterManager().getAppMonManager().getActivityContext();
        synchronized (registeredTrackingListeners) {
            UserTrackingListener existingListener = registeredTrackingListeners.get(targetKey);
            if (existingListener == null || existingListener.getActivityContext() != currentContext) {
                if (existingListener != null) {
                    try {
                        sm.removeSessionListener(existingListener);
                    } catch (Exception e) {
                        // ignored
                    }
                }
                IPCountryResolver ipCountryResolver = null;
                if (getExporterManager().containsBean(IPCountryResolver.class)) {
                    ipCountryResolver = getExporterManager().getBean(IPCountryResolver.class);
                }
                UserTrackingListener newListener = new UserTrackingListener(currentContext, ipCountryResolver);
                try {
                    sm.addSessionListener(newListener);
                    registeredTrackingListeners.put(targetKey, newListener);
                    this.userTrackingListener = newListener;
                } catch (Exception e) {
                    logger.warn("Failed to register UserTrackingListener for {}", targetKey, e);
                }
            } else {
                this.userTrackingListener = existingListener;
            }
        }
    }

    @Override
    public synchronized void start() {
        if (sessionManager == null) {
            sessionManager = resolveSessionManager();
            if (sessionManager != null && userTrackingListener == null) {
                registerUserTrackingListener(sessionManager);
            }
        }
        if (sessionManager != null) {
            if (sessionListener == null) {
                sessionListener = new SessionEventReadingListener(this);
                sessionManager.addSessionListener(sessionListener);
                changed = true;
            }
        } else if (serverLifeCycle != null && !serverLifeCycle.isStarted()) {
            if (sessionListener == null) {
                sessionListener = new SessionEventReadingListener(this);
                changed = true;
            }
        }
    }

    @Override
    public synchronized void stop() {
        changed = false;
        cachedActiveUsers = 0;
        lastCalculatedTime = 0;
        if (sessionManager != null && sessionListener != null) {
            try {
                sessionManager.removeSessionListener(sessionListener);
            } catch (Exception e) {
                // ignored
            }
        }
        sessionListener = null;
    }

    @Override
    public synchronized void destroy() {
        if (serverLifeCycle != null && serverLifeCycleListener != null) {
            try {
                serverLifeCycle.removeLifeCycleListener(serverLifeCycleListener);
            } catch (Exception e) {
                // ignored
            }
            serverLifeCycleListener = null;
            serverLifeCycle = null;
        }
        if (userTrackingListener != null) {
            String targetKey = serverId + "/" + contextName;
            synchronized (registeredTrackingListeners) {
                if (registeredTrackingListeners.remove(targetKey, userTrackingListener)) {
                    SessionManager sm = (sessionManager != null ? sessionManager : resolveSessionManager());
                    if (sm != null) {
                        try {
                            sm.removeSessionListener(userTrackingListener);
                        } catch (Exception e) {
                            // ignored
                        }
                    }
                }
            }
            userTrackingListener = null;
        }
        sessionManager = null;
    }

    @Nullable
    private SessionManager resolveSessionManager() {
        if (serverId == null) {
            return null;
        }
        try {
            SessionManagerProvider server = getExporterManager().getBean(serverId);
            return (StringUtils.hasLength(contextName) ?
                    server.getSessionManager(contextName) : server.getSessionManager());
        } catch (Exception e) {
            logger.warn("Cannot resolve session manager with {}", getEventInfo().getTarget(), e);
            return null;
        }
    }

    @Override
    public boolean isActive() {
        return (sessionListener != null);
    }

    @Override
    public String read() {
        if (sessionManager == null || sessionListener == null) {
            return null;
        }
        try {
            SessionEventData data = loadWithActiveSessions();
            changed = false;
            return data.toJson();
        } catch (Exception e) {
            logger.error(e.getMessage(), e);
            return null;
        }
    }

    @Override
    public boolean hasChanges() {
        return (sessionManager != null && sessionListener != null && changed);
    }

    void sessionCreated(@NonNull Session session) {
        changed = true;
        String json = readWithCreatedSession(session);
        getEventExporter().broadcast(json);
    }

    void sessionDestroyed(@NonNull Session session) {
        changed = true;
        String json = readWithDestroyedSession(session);
        getEventExporter().broadcast(json);
    }

    void sessionEvicted(@NonNull Session session) {
        changed = true;
        String json = readWithEvictedSession(session);
        getEventExporter().broadcast(json);
    }

    void sessionResided(@NonNull Session session) {
        changed = true;
        String json = readWithResidedSession(session);
        getEventExporter().broadcast(json);
    }

    void sessionIdChanged(@NonNull Session session, @NonNull String oldSessionId) {
        changed = true;
        String json = readWithChangedSession(session, oldSessionId);
        getEventExporter().broadcast(json);
    }

    void attributeAdded(Session session, String name) {
        if ((rootAttributeName != null && rootAttributeName.equals(name)) || USER_NAME.equals(name)) {
            if (resolveUsername(session) != null) {
                sessionCreated(session);
            }
        }
    }

    void attributeUpdated(Session session, String name) {
        if ((rootAttributeName != null && rootAttributeName.equals(name)) || USER_NAME.equals(name)) {
            sessionCreated(session);
        }
    }

    private String readWithCreatedSession(@NonNull Session session) {
        SessionEventData data = load(!session.isTempResident());
        data.setCreatedSessions(new JsonString[] { serialize(session) });
        return data.toJson();
    }

    private String readWithChangedSession(@NonNull Session session, @NonNull String oldSessionId) {
        SessionEventData data = load(false);
        data.setChangedSessions(Map.of(oldSessionId, serialize(session)));
        return data.toJson();
    }

    private String readWithDestroyedSession(@NonNull Session session) {
        SessionEventData data = load(!session.isTempResident());
        data.setDestroyedSessions(new String[] { session.getId() });
        return data.toJson();
    }

    private String readWithEvictedSession(@NonNull Session session) {
        SessionEventData data = load(!session.isTempResident());
        data.setEvictedSessions(new String[] { session.getId() });
        return data.toJson();
    }

    private String readWithResidedSession(@NonNull Session session) {
        SessionEventData data = load(true);
        data.setResidedSessions(new JsonString[] { serialize(session) });
        return data.toJson();
    }

    @NonNull
    private SessionEventData loadWithActiveSessions() {
        SessionEventData data = load(true);
        data.setFullSync(true);
        data.setCreatedSessions(getAllActiveSessions());
        return data;
    }

    @NonNull
    private SessionEventData load(boolean countUsers) {
        SessionStatistics statistics = sessionManager.getStatistics();
        SessionEventData data = new SessionEventData();
        data.setNumberOfUsers(countUsers ? getActiveUsers() : cachedActiveUsers);
        data.setNumberOfCreated(statistics.getNumberOfCreated());
        data.setNumberOfExpired(statistics.getNumberOfExpired());
        data.setNumberOfActives(statistics.getNumberOfActives());
        data.setHighestNumberOfActives(statistics.getHighestNumberOfActives());
        data.setNumberOfRejected(statistics.getNumberOfRejected());
        data.setStartTime(formatTime(statistics.getStartTime()));
        return data;
    }

    private long getActiveUsers() {
        long now = System.currentTimeMillis();
        if (now - lastCalculatedTime < ACTIVE_USERS_CACHE_TTL) {
            return cachedActiveUsers;
        }
        return countActiveUsers();
    }

    /**
     * Counts the number of distinct active users across all active sessions.
     * <p>This method never blocks. It is frequently invoked from session listener
     * callbacks, which run while the session lock of the notifying session is held
     * (e.g. during invalidation by the session scheduler). Blocking here, such as
     * with a {@code synchronized} monitor, would create a lock-order inversion with
     * other threads iterating over sessions and could deadlock the entire session
     * manager. Therefore, if another thread is already calculating, the most recently
     * cached value is returned immediately.</p>
     * @return the number of distinct active users
     */
    public long countActiveUsers() {
        long now = System.currentTimeMillis();
        if (now - lastCalculatedTime < ACTIVE_USERS_CACHE_TTL) {
            return cachedActiveUsers;
        }
        SessionManager sessionManager = this.sessionManager;
        if (sessionManager == null) {
            return 0;
        }
        if (!calculatingActiveUsers.compareAndSet(false, true)) {
            // Another thread is already calculating; do not wait for it
            return cachedActiveUsers;
        }
        try {
            // Re-check after acquiring the guard, as another thread may have just finished
            if (now - lastCalculatedTime < ACTIVE_USERS_CACHE_TTL) {
                return cachedActiveUsers;
            }
            Set<String> userKeys = new HashSet<>();
            for (SessionSnapshot snapshot : collectActiveSnapshots(sessionManager)) {
                if (!snapshot.isTempResident()) {
                    String username = resolveUsername(snapshot);
                    String ipAddress = snapshot.getAttribute(USER_IP_ADDRESS);
                    String userKey = (username != null ? "u:" + username :
                            (ipAddress != null ? "i:" + ipAddress : "s:" + snapshot.getId()));
                    userKeys.add(userKey);
                }
            }
            cachedActiveUsers = userKeys.size();
            lastCalculatedTime = now;
            return cachedActiveUsers;
        } finally {
            calculatingActiveUsers.set(false);
        }
    }

    private JsonString @NonNull [] getAllActiveSessions() {
        SessionManager sessionManager = this.sessionManager;
        if (sessionManager == null) {
            return new JsonString[0];
        }
        List<JsonString> list = new ArrayList<>();
        for (SessionSnapshot snapshot : collectActiveSnapshots(sessionManager)) {
            list.add(serialize(snapshot));
        }
        return list.toArray(new JsonString[0]);
    }

    /**
     * Collects snapshots of all active sessions.
     * <p>Only the snapshot is taken inside the iteration, which runs while the lock of
     * each visited session is held. Any further processing, such as username resolution
     * by a custom {@link SessionUserResolver} or JSON serialization, is performed on the
     * snapshots afterwards so that session locks are held as briefly as possible.</p>
     * @param sessionManager the session manager
     * @return the list of snapshots of active sessions
     */
    @NonNull
    private static List<SessionSnapshot> collectActiveSnapshots(@NonNull SessionManager sessionManager) {
        List<SessionSnapshot> snapshots = new ArrayList<>();
        sessionManager.forEachActiveSession(session -> {
            SessionSnapshot snapshot = session.getSnapshot();
            if (snapshot != null) {
                snapshots.add(snapshot);
            }
        });
        return snapshots;
    }

    @NonNull
    private JsonString serialize(@NonNull Session session) {
        SessionSnapshot snapshot = session.getSnapshot();
        if (snapshot != null) {
            return serialize(snapshot);
        }
        return new JsonBuilder()
                .nullWritable(false)
                .prettyPrint(false)
                .object()
                    .put("sessionId", session.getId())
                .endObject()
                .toJsonString();
    }

    private JsonString serialize(@NonNull SessionSnapshot snapshot) {
        AtomicInteger count = snapshot.getAttribute(USER_ACTIVITY_COUNT);
        int activityCount = (count != null ? count.get() : 0);
        boolean tempResident = snapshot.isTempResident();
        if (activityCount == 0 && !tempResident) {
            activityCount++;
        }
        return new JsonBuilder()
                .nullWritable(false)
                .prettyPrint(false)
                .object()
                    .put("sessionId", snapshot.getId())
                    .put("username", resolveUsername(snapshot))
                    .put("ipAddress", snapshot.getAttribute(USER_IP_ADDRESS))
                    .put("countryCode", snapshot.getAttribute(USER_COUNTRY_CODE))
                    .put("activityCount", activityCount)
                    .put("createAt", formatTime(snapshot.getCreationTime()))
                    .put("inactiveInterval", snapshot.getMaxInactiveInterval())
                    .put("tempResident", tempResident)
                .endObject()
                .toJsonString();
    }

    @Nullable
    private String resolveUsername(@NonNull Session session) {
        if (userResolver != null) {
            try {
                String username = userResolver.resolveUsername(contextName, session);
                if (StringUtils.hasLength(username)) {
                    return username;
                }
            } catch (Exception e) {
                if (logger.isDebugEnabled()) {
                    logger.debug("Failed to resolve username using userResolver for context {}", contextName, e);
                }
            }
        }
        if (StringUtils.hasText(usernameAttribute)) {
            try {
                Object rootObj = session.getAttribute(rootAttributeName);
                if (rootObj != null) {
                    if (nestedPropertyPath != null) {
                        Object propVal = BeanUtils.getProperty(rootObj, nestedPropertyPath);
                        if (propVal != null) {
                            return propVal.toString();
                        }
                    } else {
                        return rootObj.toString();
                    }
                }
            } catch (Exception e) {
                if (logger.isDebugEnabled()) {
                    logger.debug("Failed to resolve username attribute '{}' for context {}", usernameAttribute, contextName, e);
                }
            }
        }
        Object username = session.getAttribute(USER_NAME);
        return (username != null ? username.toString() : null);
    }

    @NonNull
    private static String formatTime(long time) {
        return Instant.ofEpochMilli(time).toString();
    }

}
