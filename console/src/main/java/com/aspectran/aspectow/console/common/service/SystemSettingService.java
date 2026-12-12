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
package com.aspectran.aspectow.console.common.service;

import com.aspectran.aspectow.console.common.model.SystemSetting;

import java.util.List;

/**
 * Service interface for managing global system settings persisted in {@code asc_system_setting}.
 *
 * <p>Created: 2026-12-12</p>
 */
public interface SystemSettingService {

    /**
     * Retrieves a system setting entity by its key.
     * @param key the setting key
     * @return the system setting, or null if not found
     */
    SystemSetting getSetting(String key);

    /**
     * Retrieves the raw string value for the given setting key.
     * @param key the setting key
     * @return the setting value, or null if not found
     */
    String getSettingValue(String key);

    /**
     * Retrieves the string value for the given setting key, or returns the default value if absent or blank.
     * @param key the setting key
     * @param defaultValue the fallback default value
     * @return the setting value or defaultValue
     */
    String getSettingValue(String key, String defaultValue);

    /**
     * Retrieves an integer setting value, falling back to {@code defaultValue} if missing or unparseable.
     * @param key the setting key
     * @param defaultValue the fallback default value
     * @return the parsed integer value or defaultValue
     */
    int getIntSettingValue(String key, int defaultValue);

    /**
     * Retrieves a boolean setting value, falling back to {@code defaultValue} if missing.
     * @param key the setting key
     * @param defaultValue the fallback default value
     * @return the parsed boolean value or defaultValue
     */
    boolean getBooleanSettingValue(String key, boolean defaultValue);

    /**
     * Retrieves all global system settings.
     * @return the list of system settings
     */
    List<SystemSetting> getAllSettings();

    /**
     * Retrieves all global system settings whose key starts with the specified prefix.
     * @param prefix the key prefix
     * @return the matching system settings
     */
    List<SystemSetting> getSettingsByPrefix(String prefix);

    /**
     * Inserts or updates a global system setting without modifying its existing description.
     * @param key the setting key
     * @param value the setting value
     */
    void saveSetting(String key, String value);

    /**
     * Inserts or updates a global system setting with an optional description.
     * @param key the setting key
     * @param value the setting value
     * @param description optional setting description (ignored on update if null)
     */
    void saveSetting(String key, String value, String description);

    /**
     * Deletes a global system setting by its key.
     * @param key the setting key
     */
    void deleteSetting(String key);

}
