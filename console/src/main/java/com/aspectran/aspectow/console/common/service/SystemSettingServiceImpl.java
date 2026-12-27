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

import com.aspectran.aspectow.console.common.db.mapper.SystemSettingMapper;
import com.aspectran.aspectow.console.common.model.SystemSetting;
import com.aspectran.core.component.bean.annotation.Autowired;
import com.aspectran.core.component.bean.annotation.Component;
import com.aspectran.mybatis.tx.SqlSessionTransactionTemplate;
import com.aspectran.mybatis.tx.TransactionDefinition;
import com.aspectran.utils.StringUtils;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

import java.time.Instant;
import java.util.Collections;
import java.util.List;
import java.util.Objects;
import java.util.function.Supplier;

/**
 * Implementation of {@link SystemSettingService}.
 * Uses {@link SqlSessionTransactionTemplate} so settings can be safely accessed
 * within lightweight transaction boundaries from both web request activities and
 * background monitoring threads.
 *
 * <p>Created: 2026-12-12</p>
 */
@Component
public class SystemSettingServiceImpl implements SystemSettingService {

    private final SystemSettingMapper systemSettingMapper;

    @Nullable
    private final SqlSessionTransactionTemplate txTemplate;

    public SystemSettingServiceImpl(@NonNull SystemSettingMapper systemSettingMapper) {
        this(systemSettingMapper, null);
    }

    @Autowired(required = false)
    public SystemSettingServiceImpl(@NonNull SystemSettingMapper systemSettingMapper,
                                    @Nullable SqlSessionTransactionTemplate txTemplate) {
        this.systemSettingMapper = Objects.requireNonNull(systemSettingMapper, "systemSettingMapper must not be null");
        this.txTemplate = txTemplate;
    }

    @Override
    public SystemSetting getSetting(String key) {
        if (!StringUtils.hasText(key)) {
            return null;
        }
        return executeRead(() -> systemSettingMapper.getSetting(key));
    }

    @Override
    public String getSettingValue(String key) {
        SystemSetting setting = getSetting(key);
        return (setting != null) ? setting.getSettingValue() : null;
    }

    @Override
    public String getSettingValue(String key, String defaultValue) {
        String value = getSettingValue(key);
        return StringUtils.hasText(value) ? value : defaultValue;
    }

    @Override
    public int getIntSettingValue(String key, int defaultValue) {
        String value = getSettingValue(key);
        if (!StringUtils.hasText(value)) {
            return defaultValue;
        }
        try {
            return Integer.parseInt(value.trim());
        } catch (NumberFormatException e) {
            return defaultValue;
        }
    }

    @Override
    public boolean getBooleanSettingValue(String key, boolean defaultValue) {
        String value = getSettingValue(key);
        if (!StringUtils.hasText(value)) {
            return defaultValue;
        }
        String trimmed = value.trim();
        if ("true".equalsIgnoreCase(trimmed) || "Y".equalsIgnoreCase(trimmed) || "1".equals(trimmed)) {
            return true;
        }
        if ("false".equalsIgnoreCase(trimmed) || "N".equalsIgnoreCase(trimmed) || "0".equals(trimmed)) {
            return false;
        }
        return defaultValue;
    }

    @Override
    public List<SystemSetting> getAllSettings() {
        return executeRead(systemSettingMapper::getAllSettings);
    }

    @Override
    public List<SystemSetting> getSettingsByPrefix(String prefix) {
        if (!StringUtils.hasText(prefix)) {
            return Collections.emptyList();
        }
        return executeRead(() -> systemSettingMapper.getSettingsByPrefix(prefix));
    }

    @Override
    public void saveSetting(String key, String value) {
        saveSetting(key, value, null);
    }

    @Override
    public void saveSetting(String key, String value, String description) {
        if (!StringUtils.hasText(key)) {
            throw new IllegalArgumentException("Setting key must not be empty");
        }
        executeWrite(() -> {
            SystemSetting existing = systemSettingMapper.getSetting(key);
            Instant now = Instant.now();
            if (existing == null) {
                SystemSetting setting = new SystemSetting();
                setting.setSettingKey(key);
                setting.setSettingValue(value);
                setting.setDescription(description);
                setting.setCreatedAt(now);
                setting.setUpdatedAt(now);
                systemSettingMapper.insertSetting(setting);
            } else {
                existing.setSettingValue(value);
                if (description != null) {
                    existing.setDescription(description);
                }
                existing.setUpdatedAt(now);
                systemSettingMapper.updateSetting(existing);
            }
        });
    }

    @Override
    public void deleteSetting(String key) {
        if (!StringUtils.hasText(key)) {
            return;
        }
        executeWrite(() -> systemSettingMapper.deleteSetting(key));
    }

    @Nullable
    private <T> T executeRead(@NonNull Supplier<T> action) {
        if (txTemplate != null) {
            return txTemplate.execute(TransactionDefinition.readOnly(), status -> action.get());
        }
        return action.get();
    }

    private void executeWrite(@NonNull Runnable action) {
        if (txTemplate != null) {
            txTemplate.executeWithoutResult(status -> action.run());
            return;
        }
        action.run();
    }

}
