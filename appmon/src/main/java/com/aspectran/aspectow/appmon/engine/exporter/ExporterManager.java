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
package com.aspectran.aspectow.appmon.engine.exporter;

import com.aspectran.aspectow.appmon.engine.exporter.event.EventExporter;
import com.aspectran.aspectow.appmon.engine.exporter.event.SessionUserExtractor;
import com.aspectran.aspectow.appmon.engine.exporter.event.activity.ActivityEventReader;
import com.aspectran.aspectow.appmon.engine.exporter.log.LogExporter;
import com.aspectran.aspectow.appmon.engine.manager.AppMonManager;
import com.aspectran.aspectow.appmon.engine.relay.CommandOptions;
import com.aspectran.core.activity.InstantAction;
import com.aspectran.utils.scheduling.ScheduledExecutorScheduler;
import com.aspectran.utils.scheduling.Scheduler;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Manages a collection of {@link Exporter} instances for a specific type and instance.
 * It is responsible for the lifecycle of the exporters and for collecting data from them.
 *
 * <p>Created: 2024-12-18</p>
 */
public class ExporterManager {

    private static final Logger logger = LoggerFactory.getLogger(ExporterManager.class);

    private final Map<String, Exporter> exporters = new LinkedHashMap<>();

    private final ExporterType exporterType;

    private final AppMonManager appMonManager;

    private final String appId;

    private SessionUserExtractor userExtractor;

    private Scheduler scheduler;

    /**
     * Instantiates a new ExporterManager.
     * @param exporterType the type of exporters to manage
     * @param appMonManager the main application manager
     * @param appId the name of the instance this manager belongs to
     */
    public ExporterManager(ExporterType exporterType, AppMonManager appMonManager, String appId) {
        this.exporterType = exporterType;
        this.appMonManager = appMonManager;
        this.appId = appId;
    }

    /**
     * Gets the type of exporters to manage.
     * @return the {@link ExporterType}
     */
    public ExporterType getExporterType() {
        return exporterType;
    }

    /**
     * Gets the main application manager.
     * @return the {@link AppMonManager}
     */
    public AppMonManager getAppMonManager() {
        return appMonManager;
    }

    /**
     * Gets the node id of the instance this manager belongs to.
     * @return the node id
     */
    public String getNodeId() {
        return appMonManager.getNodeId();
    }

    /**
     * Gets the name of the instance this manager belongs to.
     * @return the instance name
     */
    public String getAppId() {
        return appId;
    }

    /**
     * Gets the shared session user extractor configured for this application.
     * @return the session user extractor, or {@code null} if not configured
     */
    @Nullable
    public SessionUserExtractor getUserExtractor() {
        return userExtractor;
    }

    /**
     * Sets the shared session user extractor configured for this application.
     * @param userExtractor the session user extractor
     */
    public void setUserExtractor(@Nullable SessionUserExtractor userExtractor) {
        this.userExtractor = userExtractor;
    }

    /**
     * Gets the scheduler used for export tasks.
     * @return the {@link Scheduler}
     */
    public Scheduler getScheduler() {
        return scheduler;
    }

    /**
     * Adds an exporter to this manager.
     * @param exporter the exporter to add
     */
    public void addExporter(Exporter exporter) {
        exporters.put(exporter.getName(), exporter);
    }

    /**
     * Gets an exporter by its name.
     * @param name the name of the exporter
     * @param <V> the type of the exporter
     * @return the exporter instance
     * @throws IllegalArgumentException if no exporter with the given name is found
     */
    @SuppressWarnings("unchecked")
    public <V extends Exporter> V getExporter(String name) {
        Exporter exporter = exporters.get(name);
        if (exporter == null) {
            throw new IllegalArgumentException("No exporter named '" + name + "' found");
        }
        return (V)exporter;
    }

    /**
     * Collects messages from all managed exporters.
     * @param messages a list to which the collected messages will be added
     * @param commandOptions options for the command
     */
    public void collectMessages(List<String> messages, CommandOptions commandOptions) {
        String targetSubType = (commandOptions != null ? commandOptions.getSubType() : null);
        for (Exporter exporter : exporters.values()) {
            if (targetSubType != null && !targetSubType.equalsIgnoreCase(exporter.getSubType())) {
                continue;
            }
            exporter.read(messages, commandOptions);
        }
    }

    /**
     * Collects new or changed messages from all managed exporters.
     * @param messages a list to which the collected messages will be added
     * @param commandOptions options for the command
     */
    public void collectNewMessages(List<String> messages, CommandOptions commandOptions) {
        String targetSubType = (commandOptions != null ? commandOptions.getSubType() : null);
        for (Exporter exporter : exporters.values()) {
            if (targetSubType != null && !targetSubType.equalsIgnoreCase(exporter.getSubType())) {
                continue;
            }
            exporter.readIfChanged(messages, commandOptions);
        }
    }

    /**
     * Starts this manager and all its managed exporters.
     */
    public synchronized void start() {
        if (scheduler != null) {
            return;
        }
        scheduler = new ScheduledExecutorScheduler(exporterType + "ExportScheduler", true);
        scheduler.start();
        for (Exporter exporter : exporters.values()) {
            if (exporter instanceof LogExporter logExporter && !logExporter.isEnabled()) {
                continue;
            }
            try {
                exporter.start();
            } catch (Exception e) {
                logger.warn(e.getMessage(), e);
            }
        }
    }

    /**
     * Returns whether this manager has been started.
     * @return {@code true} if started, {@code false} otherwise
     */
    public synchronized boolean isStarted() {
        return (scheduler != null);
    }

    /**
     * Enables or disables all {@link LogExporter} instances managed by this manager.
     * @param enabled {@code true} to enable, {@code false} to disable
     * @return {@code true} if one or more log exporters were updated
     */
    public synchronized boolean setLogEnabled(boolean enabled) {
        if (exporterType != ExporterType.LOG) {
            return false;
        }
        boolean managerActive = isStarted();
        boolean updated = false;
        for (Exporter exporter : exporters.values()) {
            if (exporter instanceof LogExporter logExporter) {
                logExporter.applyEnabled(enabled, managerActive);
                updated = true;
            }
        }
        return updated;
    }

    /**
     * Enables or disables SQL profiling on any managed {@link ActivityEventReader}.
     * @param enabled {@code true} to enable, {@code false} to disable
     * @return {@code true} if an {@link ActivityEventReader} with SQL profiling config was updated
     */
    public boolean setSqlEnabled(boolean enabled) {
        if (exporterType != ExporterType.EVENT) {
            return false;
        }
        boolean updated = false;
        for (Exporter exporter : exporters.values()) {
            if (exporter instanceof EventExporter eventExporter &&
                    eventExporter.getEventReader() instanceof ActivityEventReader reader) {
                if (reader.setSqlProfilingEnabled(enabled)) {
                    updated = true;
                }
            }
        }
        return updated;
    }

    /**
     * Enables or disables temporary capture-all SQL tracing on any managed {@link ActivityEventReader}.
     * @param enabled {@code true} to enable, {@code false} to disable
     * @return the expiration epoch time in millis if enabled, or {@code 0L} otherwise
     */
    public long setSqlCaptureAll(boolean enabled) {
        if (exporterType != ExporterType.EVENT) {
            return 0L;
        }
        long expiresAt = 0L;
        for (Exporter exporter : exporters.values()) {
            if (exporter instanceof EventExporter eventExporter &&
                    eventExporter.getEventReader() instanceof ActivityEventReader reader) {
                long result = reader.setCaptureAllSqlEnabled(enabled);
                if (result > expiresAt) {
                    expiresAt = result;
                }
            }
        }
        return expiresAt;
    }

    /**
     * Enables or disables temporary SQL bind parameter capture on any managed {@link ActivityEventReader}.
     * @param enabled {@code true} to enable, {@code false} to disable
     * @return the expiration epoch time in millis if enabled, or {@code 0L} otherwise
     */
    public long setSqlCaptureParams(boolean enabled) {
        if (exporterType != ExporterType.EVENT) {
            return 0L;
        }
        long expiresAt = 0L;
        for (Exporter exporter : exporters.values()) {
            if (exporter instanceof EventExporter eventExporter &&
                    eventExporter.getEventReader() instanceof ActivityEventReader reader) {
                long result = reader.setCaptureSqlParamsEnabled(enabled);
                if (result > expiresAt) {
                    expiresAt = result;
                }
            }
        }
        return expiresAt;
    }

    /**
     * Stops this manager and all its managed exporters.
     */
    public synchronized void stop() {
        if (scheduler == null) {
            return;
        }
        scheduler.stop();
        scheduler = null;
        for (Exporter exporter : exporters.values()) {
            try {
                exporter.stop();
            } catch (Exception e) {
                logger.warn(e.getMessage(), e);
            }
        }
    }

    /**
     * Destroys this manager and all its managed exporters.
     */
    public synchronized void destroy() {
        stop();
        for (Exporter exporter : exporters.values()) {
            try {
                exporter.destroy();
            } catch (Exception e) {
                logger.warn(e.getMessage(), e);
            }
        }
        exporters.clear();
    }

    /**
     * Broadcasts a message using the application's export service.
     * @param message the message to broadcast
     */
    public void broadcast(String message) {
        appMonManager.getMessageRelayManager().broadcast(message);
    }

    /**
     * Executes an instant action within the ActivityContext.
     * @param instantAction the action to execute
     * @param <V> the type of the result
     * @return the result of the action
     */
    public <V> V executeInActivity(InstantAction<V> instantAction) {
        return appMonManager.executeInActivity(instantAction);
    }

    /**
     * Gets a bean from the ActivityContext by its ID.
     * @param id the ID of the bean
     * @param <V> the type of the bean
     * @return the bean instance
     */
    public <V> V getBean(@NonNull String id) {
        return appMonManager.getBean(id);
    }

    /**
     * Gets a bean from the ActivityContext by its type.
     * @param type the type of the bean
     * @param <V> the type of the bean
     * @return the bean instance
     */
    public <V> V getBean(Class<V> type) {
        return appMonManager.getBean(type);
    }

    /**
     * Checks if a bean with the given ID exists in the ActivityContext.
     * @param id the ID of the bean
     * @return {@code true} if the bean exists, {@code false} otherwise
     */
    public boolean containsBean(String id) {
        return appMonManager.containsBean(id);
    }

    /**
     * Checks if a bean of the given type exists in the ActivityContext.
     * @param type the type of the bean
     * @return {@code true} if the bean exists, {@code false} otherwise
     */
    public boolean containsBean(Class<?> type) {
        return appMonManager.containsBean(type);
    }

}
