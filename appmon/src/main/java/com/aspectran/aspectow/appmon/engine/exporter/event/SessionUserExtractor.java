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
import com.aspectran.aspectow.appmon.engine.exporter.ExporterManager;
import com.aspectran.aspectow.appmon.engine.exporter.event.session.SessionEventReader;
import com.aspectran.core.adapter.AbstractSessionAdapter;
import com.aspectran.core.adapter.SessionAdapter;
import com.aspectran.core.component.session.Session;
import com.aspectran.utils.BeanUtils;
import com.aspectran.utils.ClassUtils;
import com.aspectran.utils.StringUtils;
import com.aspectran.utils.apon.Parameters;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.Collections;
import java.util.Enumeration;
import java.util.Set;
import java.util.function.Function;

import static com.aspectran.aspectow.appmon.engine.exporter.event.session.SessionEventReader.PARAMETER_USERNAME_ATTRIBUTE;
import static com.aspectran.aspectow.appmon.engine.exporter.event.session.SessionEventReader.PARAMETER_USER_RESOLVER;
import static com.aspectran.aspectow.appmon.engine.exporter.event.session.SessionEventReader.USER_NAME;

/**
 * Extracts a username non-intrusively from a {@link SessionAdapter} or {@link Session}
 * using a configured {@link SessionUserResolver}, a {@code usernameAttribute} bean path,
 * or the default {@code user.name} session attribute.
 */
public final class SessionUserExtractor {

    private static final Logger logger = LoggerFactory.getLogger(SessionUserExtractor.class);

    @NonNull
    private final String contextName;

    @Nullable
    private final SessionUserResolver userResolver;

    @Nullable
    private final String usernameAttribute;

    @NonNull
    private final String rootAttributeName;

    @Nullable
    private final String nestedPropertyPath;

    private SessionUserExtractor(
            @NonNull String contextName,
            @Nullable SessionUserResolver userResolver,
            @Nullable String usernameAttribute,
            @NonNull String rootAttributeName,
            @Nullable String nestedPropertyPath) {
        this.contextName = contextName;
        this.userResolver = userResolver;
        this.usernameAttribute = usernameAttribute;
        this.rootAttributeName = rootAttributeName;
        this.nestedPropertyPath = nestedPropertyPath;
    }

    /**
     * Checks whether the given {@link EventInfo} explicitly declares user resolution
     * parameters ({@code userResolver} or {@code usernameAttribute}).
     * @param eventInfo the event configuration
     * @return {@code true} if explicit user resolution parameters are present
     */
    public static boolean hasExplicitUserConfig(@Nullable EventInfo eventInfo) {
        if (eventInfo == null || !eventInfo.hasParameters()) {
            return false;
        }
        Parameters params = eventInfo.getParameters();
        return (StringUtils.hasText(params.getString(PARAMETER_USER_RESOLVER)) ||
                StringUtils.hasText(params.getString(PARAMETER_USERNAME_ATTRIBUTE)));
    }

    /**
     * Creates a {@link SessionUserExtractor} from the given {@link ExporterManager} and
     * {@link EventInfo}.
     * @param exporterManager the exporter manager used to look up resolver beans
     * @param eventInfo the event configuration, may be {@code null}
     * @param contextName the application context name passed to {@link SessionUserResolver}
     * @return a configured {@link SessionUserExtractor}
     */
    @NonNull
    public static SessionUserExtractor create(
            @Nullable ExporterManager exporterManager,
            @Nullable EventInfo eventInfo,
            @Nullable String contextName) {
        String resolvedContextName = (contextName != null ? contextName : "");
        SessionUserResolver resolver = null;
        String usernameAttribute = null;
        String rootAttributeName = USER_NAME;
        String nestedPropertyPath = null;

        if (eventInfo != null && eventInfo.hasParameters()) {
            Parameters params = eventInfo.getParameters();
            String userResolverParam = params.getString(PARAMETER_USER_RESOLVER);
            if (StringUtils.hasText(userResolverParam)) {
                if (canLookupBeans(exporterManager) && exporterManager.containsBean(userResolverParam)) {
                    resolver = exporterManager.getBean(userResolverParam);
                } else {
                    try {
                        Class<?> resolverType = ClassUtils.classForName(userResolverParam);
                        resolver = (SessionUserResolver) ClassUtils.createInstance(resolverType);
                    } catch (Exception e) {
                        logger.warn("Failed to instantiate SessionUserResolver '{}'", userResolverParam, e);
                    }
                }
            } else if (canLookupBeans(exporterManager) && exporterManager.containsBean(SessionUserResolver.class)) {
                resolver = exporterManager.getBean(SessionUserResolver.class);
            }

            usernameAttribute = params.getString(PARAMETER_USERNAME_ATTRIBUTE);
            if (StringUtils.hasText(usernameAttribute)) {
                int dotIdx = usernameAttribute.indexOf('.');
                if (dotIdx > 0) {
                    rootAttributeName = usernameAttribute.substring(0, dotIdx);
                    nestedPropertyPath = usernameAttribute.substring(dotIdx + 1);
                } else {
                    rootAttributeName = usernameAttribute;
                }
            }
        } else if (canLookupBeans(exporterManager) && exporterManager.containsBean(SessionUserResolver.class)) {
            resolver = exporterManager.getBean(SessionUserResolver.class);
        }

        return new SessionUserExtractor(
                resolvedContextName, resolver, usernameAttribute, rootAttributeName, nestedPropertyPath);
    }

    private static boolean canLookupBeans(@Nullable ExporterManager exporterManager) {
        return (exporterManager != null && exporterManager.getAppMonManager() != null);
    }

    /**
     * Checks whether the given session attribute name can supply or affect the
     * resolved username.
     * @param attributeName the session attribute name
     * @return {@code true} if the attribute is relevant for username extraction
     */
    public boolean isUsernameAttribute(@Nullable String attributeName) {
        return (rootAttributeName.equals(attributeName) || USER_NAME.equals(attributeName));
    }

    /**
     * Resolves the username from a core {@link Session} or {@link com.aspectran.core.component.session.SessionSnapshot}.
     * @param session the session instance
     * @return the resolved username, or {@code null} if not available
     */
    @Nullable
    public String extractUsername(@Nullable Session session) {
        if (session == null) {
            return null;
        }
        if (userResolver != null) {
            try {
                String username = userResolver.resolveUsername(contextName, new ReadOnlyCoreSessionAdapter(session));
                if (StringUtils.hasLength(username)) {
                    return username;
                }
            } catch (Exception e) {
                if (logger.isDebugEnabled()) {
                    logger.debug("Failed to resolve username using userResolver for context {}", contextName, e);
                }
            }
        }
        return extractFromAttributeLookup(session::getAttribute);
    }

    /**
     * Resolves the username from a {@link SessionAdapter} without creating a new session.
     * @param sessionAdapter the session adapter
     * @return the resolved username, or {@code null} if no session exists or no username is found
     */
    @Nullable
    public String extractUsername(@Nullable SessionAdapter sessionAdapter) {
        if (sessionAdapter == null || sessionAdapter.getId() == null) {
            return null;
        }
        if (userResolver != null) {
            try {
                String username = userResolver.resolveUsername(contextName, sessionAdapter);
                if (StringUtils.hasLength(username)) {
                    return username;
                }
            } catch (Exception e) {
                if (logger.isDebugEnabled()) {
                    logger.debug("Failed to resolve username using userResolver for context {}", contextName, e);
                }
            }
        }
        return extractFromAttributeLookup(sessionAdapter::getAttribute);
    }

    @Nullable
    private String extractFromAttributeLookup(@NonNull Function<String, Object> attributeGetter) {
        if (StringUtils.hasText(usernameAttribute)) {
            try {
                Object rootObj = attributeGetter.apply(rootAttributeName);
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
                    logger.debug("Failed to resolve username attribute '{}' for context {}",
                            usernameAttribute, contextName, e);
                }
            }
        }
        Object username = attributeGetter.apply(USER_NAME);
        return (username != null ? username.toString() : null);
    }

    /**
     * Lightweight read-only {@link SessionAdapter} delegating to a core {@link Session}
     * (including {@link com.aspectran.core.component.session.SessionSnapshot}) so
     * {@link SessionEventReader} can invoke {@link SessionUserResolver} uniformly.
     */
    private static final class ReadOnlyCoreSessionAdapter extends AbstractSessionAdapter {

        private final Session session;

        ReadOnlyCoreSessionAdapter(@NonNull Session session) {
            super(session);
            this.session = session;
        }

        @Override
        public String getId() {
            return session.getId();
        }

        @Override
        public String getId(boolean create) {
            return session.getId();
        }

        @Override
        public long getCreationTime() {
            return session.getCreationTime();
        }

        @Override
        public long getLastAccessedTime() {
            return session.getLastAccessedTime();
        }

        @Override
        public int getMaxInactiveInterval() {
            return session.getMaxInactiveInterval();
        }

        @Override
        public void setMaxInactiveInterval(int interval) {
            throw new UnsupportedOperationException("Session adapter is read-only");
        }

        @Override
        public @NonNull Enumeration<String> getAttributeNames() {
            return Collections.enumeration(session.getAttributeNames());
        }

        @Override
        public Set<String> getAttributeNameSet() {
            return session.getAttributeNames();
        }

        @Override
        public <T> T getAttribute(String name) {
            return session.getAttribute(name);
        }

        @Override
        public void setAttribute(String name, Object value) {
            throw new UnsupportedOperationException("Session adapter is read-only");
        }

        @Override
        public void removeAttribute(String name) {
            throw new UnsupportedOperationException("Session adapter is read-only");
        }

        @Override
        public void invalidate() {
            throw new UnsupportedOperationException("Session adapter is read-only");
        }

        @Override
        public boolean isValid() {
            return session.isValid();
        }

        @Override
        public boolean isNew() {
            return session.isNew();
        }

        @Override
        public long getRemainingInactiveInterval() {
            return session.getRemainingInactiveInterval();
        }

        @Override
        public String changeSessionId() {
            throw new UnsupportedOperationException("Session adapter is read-only");
        }

    }

}
