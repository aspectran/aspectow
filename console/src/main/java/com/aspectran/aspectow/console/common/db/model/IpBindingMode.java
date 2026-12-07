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
package com.aspectran.aspectow.console.common.db.model;

/**
 * Defines how a user's session and remember-me token are bound to their IP address.
 */
public enum IpBindingMode {

    /** Requires exact IP address match (default). */
    STRICT,

    /** Allows IP changes when User-Agent and country code match. */
    RELAXED,

    /** Disables IP binding validation. */
    NONE;

    /**
     * Resolves an {@link IpBindingMode} from the given string value,
     * defaulting to {@link #STRICT} when null, blank, or unrecognized.
     * @param value the mode string
     * @return the resolved {@link IpBindingMode}
     */
    public static IpBindingMode resolve(String value) {
        if (value != null) {
            for (IpBindingMode mode : values()) {
                if (mode.name().equalsIgnoreCase(value.trim())) {
                    return mode;
                }
            }
        }
        return STRICT;
    }

}
