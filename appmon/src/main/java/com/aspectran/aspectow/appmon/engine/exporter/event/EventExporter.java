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

import com.aspectran.aspectow.appmon.engine.config.EventInfo;
import com.aspectran.aspectow.appmon.engine.exporter.AbstractExporter;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterManager;
import com.aspectran.aspectow.appmon.engine.relay.CommandOptions;
import com.aspectran.utils.ToStringBuilder;
import org.jspecify.annotations.NonNull;

import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import static com.aspectran.aspectow.appmon.engine.relay.CommandOptions.COMMAND_REFRESH;

/**
 * An exporter for collecting and broadcasting event data.
 * It uses an {@link EventReader} to read data and can periodically broadcast changes.
 *
 * <p>Created: 2024-12-18</p>
 */
public class EventExporter extends AbstractExporter {

    private final ExporterManager exporterManager;

    private final EventInfo eventInfo;

    private final EventReader eventReader;

    private final String prefix;

    private final Map<String, String> subTypePrefixes = new ConcurrentHashMap<>();

    private final int sampleInterval;

    private EventExportTimer timer;

    /**
     * Instantiates a new EventExporter.
     * @param exporterManager the exporter manager
     * @param eventInfo the event configuration
     * @param eventReader the reader for the event data
     */
    public EventExporter(
            @NonNull ExporterManager exporterManager,
            @NonNull EventInfo eventInfo,
            @NonNull EventReader eventReader) {
        super(eventReader.getType());
        this.exporterManager = exporterManager;
        this.eventInfo = eventInfo;
        this.eventReader = eventReader;
        String appId = (eventInfo.getAppId() != null ? eventInfo.getAppId() : exporterManager.getAppId());
        this.prefix = exporterManager.getNodeId() + ":" + appId + ":" + getType() + ":" + eventInfo.getEventId() + ":";
        this.sampleInterval = eventInfo.getSampleInterval();
    }

    public EventReader getEventReader() {
        return eventReader;
    }

    @Override
    public String getName() {
        return eventInfo.getEventId();
    }

    @Override
    public void read(@NonNull List<String> messages, CommandOptions commandOptions) {
        String json = eventReader.read();
        if (json != null) {
            messages.add(prefix + json);
        }
        eventReader.readExtra(messages, commandOptions);
    }

    @Override
    public void readIfChanged(@NonNull List<String> messages, CommandOptions commandOptions) {
        if ((commandOptions != null && commandOptions.hasCommand(COMMAND_REFRESH)) || eventReader.hasChanges()) {
            read(messages, commandOptions);
        }
    }

    @Override
    public void broadcast(String message) {
        if (message != null) {
            exporterManager.broadcast(prefix + message);
        }
    }

    /**
     * Broadcasts a message under an event subtype (e.g. {@code event/trace}).
     * @param subType the event subtype name
     * @param message the message payload
     */
    public void broadcast(@NonNull String subType, String message) {
        if (message != null) {
            exporterManager.broadcast(getPrefix(subType) + message);
        }
    }

    /**
     * Returns the full message prefix for the specified event subtype.
     * @param subType the event subtype name
     * @return the formatted message prefix
     */
    @NonNull
    public String getPrefix(@NonNull String subType) {
        String appId = (eventInfo.getAppId() != null ? eventInfo.getAppId() : exporterManager.getAppId());
        return subTypePrefixes.computeIfAbsent(subType, st ->
                exporterManager.getNodeId() + ":" + appId + ":" +
                        getType() + "/" + st + ":" + eventInfo.getEventId() + ":");
    }

    void broadcastIfChanged() {
        if (eventReader.hasChanges()) {
            broadcast(eventReader.read());
        }
    }

    @Override
    protected void doStart() throws Exception {
        eventReader.start();
        if (sampleInterval > 0 && eventReader.isActive()) {
            if (timer == null) {
                timer = new EventExportTimer(exporterManager, this, sampleInterval);
                timer.schedule();
            }
        }
    }

    @Override
    protected void doStop() throws Exception {
        if (timer != null) {
            timer.destroy();
            timer = null;
        }
        eventReader.stop();
    }

    @Override
    public void destroy() {
        if (timer != null) {
            timer.destroy();
            timer = null;
        }
        eventReader.destroy();
    }

    @Override
    public String toString() {
        return ToStringBuilder.toString(eventInfo);
    }

}
