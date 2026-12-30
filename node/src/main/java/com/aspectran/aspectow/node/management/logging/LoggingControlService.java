/*
 * Copyright (c) 2026-present The Aspectran Project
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
package com.aspectran.aspectow.node.management.logging;

import com.aspectran.core.context.logging.LoggerInfo;
import com.aspectran.core.context.logging.LoggingContextManager;
import com.aspectran.core.context.logging.LoggingContextManagerSupport;
import com.aspectran.core.context.logging.LoggingStatus;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Node-local service bridging {@link LoggingContextManager} SPI calls to serializable
 * structures for local and remote management via {@code RemoteCommandManager}.
 *
 * <p>Created: 2026-12-29</p>
 */
public class LoggingControlService {

    /**
     * Collects current logging subsystem status and matching logger entries.
     * @param filter optional case-insensitive substring filter for logger names
     * @param configuredOnly {@code true} to list only loggers with explicit levels or appenders
     * @return a map containing {@code status} and {@code loggers}
     */
    @NonNull
    public Map<String, Object> inspectData(@Nullable String filter, boolean configuredOnly) {
        LoggingContextManager manager = requireManager();
        LoggingStatus status = manager.getStatus();
        List<LoggerInfo> loggers = manager.getLoggers(filter, configuredOnly);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("status", toStatusMap(status));
        result.put("loggers", loggers.stream().map(LoggingControlService::toLoggerMap).toList());
        return result;
    }

    /**
     * Updates a logger's global level at runtime.
     * @param loggerName the target logger name (supports {@code "root"})
     * @param level the target level string, or {@code null}/{@code INHERIT} to inherit from parent
     * @return a map containing {@code updated}, {@code logger}, and updated {@code status}
     */
    @NonNull
    public Map<String, Object> setLoggerLevel(@NonNull String loggerName, @Nullable String level) {
        LoggingContextManager manager = requireManager();
        boolean updated = manager.setLoggerLevel(loggerName, level);
        LoggerInfo info = manager.getLogger(loggerName);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("updated", updated);
        if (info != null) {
            result.put("logger", toLoggerMap(info));
        }
        result.put("status", toStatusMap(manager.getStatus()));
        return result;
    }

    /**
     * Resets a logger's global level back to its initial configured level captured at startup,
     * or clears it to inherit from its parent if it had no initial configured level.
     * @param loggerName the target logger name (supports {@code "root"})
     * @return a map containing {@code updated}, {@code logger}, and updated {@code status}
     */
    @NonNull
    public Map<String, Object> resetLoggerLevel(@NonNull String loggerName) {
        LoggingContextManager manager = requireManager();
        boolean updated = manager.resetLoggerLevel(loggerName);
        LoggerInfo info = manager.getLogger(loggerName);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("updated", updated);
        if (info != null) {
            result.put("logger", toLoggerMap(info));
        }
        result.put("status", toStatusMap(manager.getStatus()));
        return result;
    }

    /**
     * Sets or clears a logger level override scoped to a specific logging group.
     * @param groupName the logging group name
     * @param loggerName the logger or package name
     * @param level the target level string, or {@code null}/{@code INHERIT}/{@code RESET} to remove
     * @return a map containing {@code updated} and updated {@code status}
     */
    @NonNull
    public Map<String, Object> setGroupLoggerLevel(@NonNull String groupName,
                                                   @NonNull String loggerName,
                                                   @Nullable String level) {
        LoggingContextManager manager = requireManager();
        boolean updated = manager.setGroupLoggerLevel(groupName, loggerName, level);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("updated", updated);
        result.put("status", toStatusMap(manager.getStatus()));
        return result;
    }

    /**
     * Clears dynamic overrides for a specific logging group or all groups.
     * @param groupName the logging group name, or {@code null} to clear all
     * @return a map containing {@code cleared} and updated {@code status}
     */
    @NonNull
    public Map<String, Object> resetGroupLoggerLevels(@Nullable String groupName) {
        LoggingContextManager manager = requireManager();
        boolean cleared = manager.resetGroupLoggerLevels(groupName);

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("cleared", cleared);
        result.put("status", toStatusMap(manager.getStatus()));
        return result;
    }

    @NonNull
    private LoggingContextManager requireManager() {
        LoggingContextManager manager = LoggingContextManagerSupport.find(getClass().getClassLoader());
        if (manager == null) {
            throw new IllegalStateException("No active LoggingContextManager is available on this node");
        }
        return manager;
    }

    @NonNull
    public static Map<String, Object> toStatusMap(@NonNull LoggingStatus status) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("engineMode", status.engineMode());
        map.put("logsDir", status.logsDir());
        map.put("archivedLogsDir", status.archivedLogsDir());
        map.put("charset", status.charset());
        map.put("activeAppenders", status.activeAppenders());
        map.put("replayedBootEventCount", status.replayedBootEventCount());
        map.put("groupOverrides", status.groupOverrides());
        return map;
    }

    @NonNull
    public static Map<String, Object> toLoggerMap(@NonNull LoggerInfo info) {
        Map<String, Object> map = new LinkedHashMap<>();
        map.put("name", info.name());
        map.put("initialLevel", info.initialLevel());
        map.put("configuredLevel", info.configuredLevel());
        map.put("effectiveLevel", info.effectiveLevel());
        map.put("additive", info.additive());
        map.put("appenderNames", info.appenderNames());
        return map;
    }

}
