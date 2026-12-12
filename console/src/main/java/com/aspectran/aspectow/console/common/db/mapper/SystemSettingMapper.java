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
package com.aspectran.aspectow.console.common.db.mapper;

import com.aspectran.aspectow.console.common.db.tx.ConsoleSqlMapperProvider;
import com.aspectran.aspectow.console.common.model.SystemSetting;
import com.aspectran.core.component.bean.annotation.Autowired;
import com.aspectran.core.component.bean.annotation.Bean;
import com.aspectran.core.component.bean.annotation.Component;
import com.aspectran.mybatis.SqlMapperAccess;
import org.apache.ibatis.annotations.Mapper;

import java.util.List;

/**
 * The MyBatis mapper interface for global system settings ({@code asc_system_setting}).
 *
 * <p>Created: 2026-12-12</p>
 */
@Mapper
public interface SystemSettingMapper {

    /**
     * Retrieves a system setting by its key.
     * @param settingKey the setting key
     * @return the system setting, or null if not found
     */
    SystemSetting getSetting(String settingKey);

    /**
     * Retrieves all system settings ordered by key.
     * @return the list of system settings
     */
    List<SystemSetting> getAllSettings();

    /**
     * Retrieves system settings whose key starts with the specified prefix.
     * @param prefix the key prefix
     * @return the list of matching system settings
     */
    List<SystemSetting> getSettingsByPrefix(String prefix);

    /**
     * Inserts a new system setting.
     * @param setting the system setting to insert
     * @return the number of affected rows
     */
    int insertSetting(SystemSetting setting);

    /**
     * Updates an existing system setting.
     * @param setting the system setting to update
     * @return the number of affected rows
     */
    int updateSetting(SystemSetting setting);

    /**
     * Deletes a system setting by its key.
     * @param settingKey the setting key to delete
     * @return the number of affected rows
     */
    int deleteSetting(String settingKey);

    /**
     * Data Access Object (DAO) for {@link SystemSettingMapper}.
     */
    @Component
    @Bean("console.systemSettingDao")
    class Dao extends SqlMapperAccess<SystemSettingMapper> implements SystemSettingMapper {

        @Autowired
        public Dao(ConsoleSqlMapperProvider sqlMapperProvider) {
            super(sqlMapperProvider);
        }

        @Override
        public SystemSetting getSetting(String settingKey) {
            return mapper().getSetting(settingKey);
        }

        @Override
        public List<SystemSetting> getAllSettings() {
            return mapper().getAllSettings();
        }

        @Override
        public List<SystemSetting> getSettingsByPrefix(String prefix) {
            return mapper().getSettingsByPrefix(prefix);
        }

        @Override
        public int insertSetting(SystemSetting setting) {
            return mapper().insertSetting(setting);
        }

        @Override
        public int updateSetting(SystemSetting setting) {
            return mapper().updateSetting(setting);
        }

        @Override
        public int deleteSetting(String settingKey) {
            return mapper().deleteSetting(settingKey);
        }
    }

}
