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
package com.aspectran.aspectow.console.common.model;

import com.aspectran.utils.ToStringBuilder;

import java.io.Serial;
import java.io.Serializable;
import java.time.Instant;

/**
 * Entity representing a global system configuration setting stored in {@code asc_system_setting}.
 *
 * <p>Created: 2026-12-12</p>
 */
public class SystemSetting implements Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    private String settingKey;
    private String settingValue;
    private String description;
    private Instant createdAt;
    private Instant updatedAt;

    public String getSettingKey() {
        return settingKey;
    }

    public void setSettingKey(String settingKey) {
        this.settingKey = settingKey;
    }

    public String getSettingValue() {
        return settingValue;
    }

    public void setSettingValue(String settingValue) {
        this.settingValue = settingValue;
    }

    public String getDescription() {
        return description;
    }

    public void setDescription(String description) {
        this.description = description;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(Instant createdAt) {
        this.createdAt = createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedAt(Instant updatedAt) {
        this.updatedAt = updatedAt;
    }

    @Override
    public String toString() {
        ToStringBuilder tsb = new ToStringBuilder();
        tsb.append("settingKey", settingKey);
        tsb.append("settingValue", settingValue);
        tsb.append("description", description);
        tsb.append("createdAt", createdAt);
        tsb.append("updatedAt", updatedAt);
        return tsb.toString();
    }

}
