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
package com.aspectran.aspectow.appmon.common.support;

import com.aspectran.core.adapter.SessionAdapter;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

/**
 * Strategy interface for resolving a username from a {@link SessionAdapter}.
 *
 * <p>Implementations may be invoked both during request-scoped activity tracking
 * (receiving the runtime's {@link SessionAdapter}, such as Tow, Netty, or Servlet
 * {@code HttpSessionAdapter}) and from {@code SessionEventReader} (receiving a
 * lightweight read-only {@link SessionAdapter} wrapping Aspectran's core
 * {@code Session} or {@code SessionSnapshot}).</p>
 *
 * <p>Accordingly, implementations should use only standard read-only
 * {@link SessionAdapter} methods (such as {@link SessionAdapter#getAttribute(String)},
 * {@link SessionAdapter#getAttributeNameSet()}, and {@link SessionAdapter#getId()}),
 * must not invoke mutating operations (which throw
 * {@link UnsupportedOperationException} on read-only adapters), and must not rely on
 * {@link SessionAdapter#getAdaptee()} returning a specific container session type.</p>
 *
 * <p>Created: 2026-08-16</p>
 */
public interface SessionUserResolver {

    /**
     * Resolves the username from the given session adapter.
     * @param contextName the context name (e.g., "root", "jpetstore", "petclinic")
     * @param sessionAdapter the session adapter instance
     * @return the resolved username, or null if not authenticated
     */
    @Nullable
    String resolveUsername(@NonNull String contextName, @NonNull SessionAdapter sessionAdapter);

    /**
     * Resolves the username from the given session adapter.
     * @param sessionAdapter the session adapter instance
     * @return the resolved username, or null if not authenticated
     */
    @Nullable
    default String resolveUsername(@NonNull SessionAdapter sessionAdapter) {
        return resolveUsername("", sessionAdapter);
    }

}
