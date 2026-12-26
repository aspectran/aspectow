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
package com.aspectran.aspectow.appmon.engine.relay;

import com.aspectran.aspectow.appmon.engine.exporter.ExporterType;
import com.aspectran.utils.Assert;
import com.aspectran.utils.StringUtils;
import com.aspectran.utils.apon.AponFormat;
import com.aspectran.utils.apon.AponRenderStyle;
import com.aspectran.utils.apon.DefaultParameters;
import com.aspectran.utils.apon.ParameterKey;
import com.aspectran.utils.apon.ValueType;
import org.jspecify.annotations.Nullable;

/**
 * Parses and holds command options sent from clients.
 * This class is based on APON (Aspectran Parameters Object Notation) to handle key-value pairs.
 *
 * <p>Created: 2020. 12. 24.</p>
 */
public class CommandOptions extends DefaultParameters {

    /** Command to check connection liveness (ping) */
    public static final String COMMAND_PING = "ping";

    /** Command to subscribe to application monitoring events */
    public static final String COMMAND_SUBSCRIBE = "subscribe";

    /** Command to unsubscribe from application monitoring events */
    public static final String COMMAND_UNSUBSCRIBE = "unsubscribe";

    /** Command to signal that a connection has been established */
    public static final String COMMAND_ESTABLISHED = "established";

    /** Command to refresh the current view or data */
    public static final String COMMAND_REFRESH = "refresh";

    /** Command to load previous data records */
    public static final String COMMAND_LOAD_PREVIOUS = "loadPrevious";

    /** Command to focus on a specific app */
    public static final String COMMAND_FOCUS = "focus";

    /** Command to enable or disable SQL profiling for an app */
    public static final String COMMAND_SET_SQL_ENABLED = "setSqlEnabled";

    /** Command to enable or disable temporary capture-all SQL tracing for an app */
    public static final String COMMAND_SET_SQL_CAPTURE_ALL = "setSqlCaptureAll";

    /** Command to enable or disable temporary SQL bind parameter capture for an app */
    public static final String COMMAND_SET_SQL_CAPTURE_PARAMS = "setSqlCaptureParams";

    /** Command to enable or disable log streaming for an app */
    public static final String COMMAND_SET_LOG_ENABLED = "setLogEnabled";

    private static final ParameterKey command;
    private static final ParameterKey nodeId;
    private static final ParameterKey groupId;
    private static final ParameterKey appId;
    private static final ParameterKey sessionId;
    private static final ParameterKey nodeToSubscribe;
    private static final ParameterKey appsToSubscribe;
    private static final ParameterKey scope;
    private static final ParameterKey type;
    private static final ParameterKey logId;
    private static final ParameterKey loadedLines;
    private static final ParameterKey withLogs;
    private static final ParameterKey dateUnit;
    private static final ParameterKey dateOffset;
    private static final ParameterKey timeZone;
    private static final ParameterKey period;
    private static final ParameterKey baseDate;
    private static final ParameterKey enabled;

    private static final ParameterKey[] parameterKeys;

    static {
        command = new ParameterKey("command", ValueType.STRING);
        nodeId = new ParameterKey("nodeId", ValueType.STRING);
        groupId = new ParameterKey("groupId", ValueType.STRING);
        appId = new ParameterKey("appId", ValueType.STRING);
        sessionId = new ParameterKey("sessionId", ValueType.STRING);
        nodeToSubscribe = new ParameterKey("nodeToSubscribe", ValueType.STRING);
        appsToSubscribe = new ParameterKey("appsToSubscribe", ValueType.STRING);
        scope = new ParameterKey("scope", ValueType.STRING);
        type = new ParameterKey("type", ValueType.STRING);
        logId = new ParameterKey("logId", ValueType.STRING);
        loadedLines = new ParameterKey("loadedLines", ValueType.INT);
        withLogs = new ParameterKey("withLogs", ValueType.BOOLEAN);
        dateUnit = new ParameterKey("dateUnit", ValueType.STRING);
        dateOffset = new ParameterKey("dateOffset", ValueType.STRING);
        timeZone = new ParameterKey("timeZone", ValueType.STRING);
        period = new ParameterKey("period", ValueType.STRING);
        baseDate = new ParameterKey("baseDate", ValueType.STRING);
        enabled = new ParameterKey("enabled", ValueType.BOOLEAN);

        parameterKeys = new ParameterKey[] {
                command,
                nodeId,
                groupId,
                appId,
                sessionId,
                nodeToSubscribe,
                appsToSubscribe,
                scope,
                type,
                logId,
                loadedLines,
                withLogs,
                dateUnit,
                dateOffset,
                timeZone,
                period,
                baseDate,
                enabled
        };
    }

    /**
     * Constructs a new empty CommandOptions.
     */
    public CommandOptions() {
        super(parameterKeys);
        setRenderStyle(AponRenderStyle.COMPACT);
    }

    /**
     * Parses the command string and populates the parameter values.
     * @param command the command string to parse
     * @throws Exception if parsing fails
     */
    public void parseCommand(String command) throws Exception {
        readFrom(parseAsApon(command));
    }

    /**
     * Converts a simplified semicolon-separated command format into a standard APON format.
     * @param text the raw command string
     * @return the APON formatted string
     * @throws IllegalArgumentException if the format is invalid
     */
    private String parseAsApon(String text) {
        Assert.hasText(text, "text must not be null or empty");
        if (text.startsWith("[")) {
            int idx = text.indexOf("]");
            if (idx == -1) {
                throw new IllegalArgumentException("Invalid command format: " + text);
            }
            String nodeId = text.substring(1, idx);
            String[] options = StringUtils.split(text.substring(idx + 1), ";");
            String[] lines = new String[options.length + 1];
            lines[0] = CommandOptions.nodeId.getName() + ":" + nodeId;
            System.arraycopy(options, 0, lines, 1, options.length);
            return StringUtils.join(lines, AponFormat.NEW_LINE);
        } else {
            String[] lines = StringUtils.split(text, ";");
            return StringUtils.join(lines, AponFormat.NEW_LINE);
        }
    }

    /**
     * Returns the name of the command.
     * @return the command name
     */
    public String getCommand() {
        return getString(command);
    }

    /**
     * Sets the name of the command.
     * @param command the command name
     */
    public void setCommand(String command) {
        putValue(CommandOptions.command, command);
    }

    /**
     * Checks if the specified command is equal to the current command.
     * @param command the command name to compare
     * @return true if the commands match, false otherwise
     */
    public boolean hasCommand(String command) {
        return (command != null && command.equals(getCommand()));
    }

    /**
     * Returns the target node ID.
     * @return the node ID
     */
    public String getNodeId() {
        return getString(nodeId);
    }

    /**
     * Sets the target node ID.
     * @param nodeId the node ID to set
     */
    public void setNodeId(String nodeId) {
        putValue(CommandOptions.nodeId, nodeId);
    }

    /**
     * Returns the target group ID.
     * @return the group ID
     */
    public String getGroupId() {
        return getString(groupId);
    }

    /**
     * Sets the target group ID.
     * @param groupId the group ID to set
     */
    public void setGroupId(String groupId) {
        putValue(CommandOptions.groupId, groupId);
    }

    /**
     * Returns the specific instance name.
     * @return the instance name
     */
    public String getAppId() {
        return getString(appId);
    }

    /**
     * Sets the specific instance name.
     * @param appId the instance name
     */
    public void setAppId(String appId) {
        putValue(CommandOptions.appId, appId);
    }

    /**
     * Returns the list of instances to subscribe to, usually as a comma-separated string.
     * @return the instances to subscribe to
     */
    public String getAppsToSubscribe() {
        return getString(appsToSubscribe);
    }

    /**
     * Sets the list of instances to subscribe to.
     * @param appsToSubscribe the instances to subscribe to
     */
    public void setAppsToSubscribe(String appsToSubscribe) {
        putValue(CommandOptions.appsToSubscribe, appsToSubscribe);
    }

    /**
     * Returns the node ID that should be subscribed to.
     * @return the node ID to subscribe
     */
    public String getNodeToSubscribe() {
        return getString(nodeToSubscribe);
    }

    /**
     * Sets the node ID that should be subscribed to.
     * @param nodeToSubscribe the node ID to subscribe to
     */
    public void setNodeToSubscribe(String nodeToSubscribe) {
        putValue(CommandOptions.nodeToSubscribe, nodeToSubscribe);
    }

    /**
     * Returns the scope of the request (e.g. "group" or "node").
     * @return the scope
     */
    public String getScope() {
        return getString(scope);
    }

    /**
     * Sets the scope of the request (e.g. "group" or "node").
     * @param scope the scope to set
     */
    public void setScope(String scope) {
        putValue(CommandOptions.scope, scope);
    }

    /**
     * Checks if a scope is specified in the options.
     * @return true if a scope exists, false otherwise
     */
    public boolean hasScope() {
        return hasValue(scope);
    }

    /**
     * Checks if the scope of the request is set to "group".
     * @return true if the scope is "group" (case-insensitive), false otherwise
     */
    public boolean isGroupScope() {
        return "group".equalsIgnoreCase(getScope());
    }

    /**
     * Checks if the scope of the request is set to "none".
     * The comparison is case-insensitive.
     * @return true if the scope is "none" (case-insensitive), false otherwise
     */
    public boolean isNoneScope() {
        return "none".equalsIgnoreCase(getScope());
    }

    /**
     * Checks if a type is specified in the options.
     * @return true if a type exists, false otherwise
     */
    public boolean hasType() {
        return hasValue(type);
    }

    /**
     * Returns the type of the exporter.
     * @return the type string
     */
    public String getType() {
        return getString(type);
    }

    /**
     * Sets the type of the exporter.
     * @param type the type string
     */
    public void setType(String type) {
        putValue(CommandOptions.type, type);
    }

    /**
     * Returns the resolved {@link ExporterType} based on the type option.
     * @return the exporter type, or {@code null} if not specified or unknown
     */
    @Nullable
    public ExporterType getExporterType() {
        return ExporterType.resolve(getType());
    }

    /**
     * Checks if a sub-type is specified in the type option.
     * @return true if a sub-type exists, false otherwise
     */
    public boolean hasSubType() {
        return (getSubType() != null);
    }

    /**
     * Returns the sub-type of the exporter if specified (e.g., "chart" in "data/chart").
     * @return the sub-type string, or {@code null} if not specified
     */
    @Nullable
    public String getSubType() {
        String typeStr = getType();
        if (typeStr != null) {
            int slashIdx = typeStr.indexOf('/');
            if (slashIdx != -1 && slashIdx < typeStr.length() - 1) {
                return typeStr.substring(slashIdx + 1);
            }
        }
        return null;
    }

    /**
     * Returns the relay session ID.
     * @return the session ID
     */
    public String getSessionId() {
        return getString(sessionId);
    }

    /**
     * Sets the relay session ID.
     * @param sessionId the session ID to set
     */
    public void setSessionId(String sessionId) {
        putValue(CommandOptions.sessionId, sessionId);
    }

    /**
     * Returns the log file name.
     * @return the log name
     */
    public String getLogId() {
        return getString(logId);
    }

    /**
     * Sets the log file name.
     * @param logId the log name
     */
    public void setLogId(String logId) {
        putValue(CommandOptions.logId, logId);
    }

    /**
     * Checks if a log ID is specified in the options.
     * @return true if a log ID exists, false otherwise
     */
    public boolean hasLogId() {
        return hasValue(logId);
    }

    /**
     * Returns the number of lines already loaded from the log.
     * @return the number of loaded lines
     */
    public int getLoadedLines() {
        return getInt(loadedLines);
    }

    /**
     * Sets the number of lines already loaded from the log.
     * @param loadedLines the number of loaded lines
     */
    public void setLoadedLines(int loadedLines) {
        putValue(CommandOptions.loadedLines, loadedLines);
    }

    /**
     * Returns whether the request should include log data.
     * @return true if log data should be included, false otherwise
     */
    public boolean isWithLogs() {
        return getBoolean(withLogs, false);
    }

    /**
     * Sets whether the request should include log data.
     * @param withLogs true if log data should be included, false otherwise
     */
    public void setWithLogs(boolean withLogs) {
        putValue(CommandOptions.withLogs, withLogs);
    }

    /**
     * Sets the time zone ID.
     * @param timeZone the time zone ID
     */
    public void setTimeZone(String timeZone) {
        putValue(CommandOptions.timeZone, timeZone);
    }

    /**
     * Returns the date unit (e.g., "hour", "day") for time-series data.
     * @return the date unit
     */
    public String getDateUnit() {
        return getString(dateUnit);
    }

    /**
     * Sets the date unit for time-series data.
     * @param dateUnit the date unit
     */
    public void setDateUnit(String dateUnit) {
        putValue(CommandOptions.dateUnit, dateUnit);
    }

    /**
     * Returns the date offset for filtering historical data.
     * @return the date offset string
     */
    public String getDateOffset() {
        return getString(dateOffset);
    }

    /**
     * Sets the date offset for filtering historical data.
     * @param dateOffset the date offset string
     */
    public void setDateOffset(String dateOffset) {
        putValue(CommandOptions.dateOffset, dateOffset);
    }

    /**
     * Returns whether a time zone has been specified.
     * @return true if a time zone exists, false otherwise
     */
    public boolean hasTimeZone() {
        return hasValue(timeZone);
    }

    /**
     * Returns the time zone ID.
     * @return the time zone ID
     */
    public String getTimeZone() {
        return getString(timeZone);
    }

    /**
     * Returns the period for chart data ("live", "day", "week", "month").
     * @return the period string
     */
    public String getPeriod() {
        return getString(period);
    }

    /**
     * Sets the period for chart data.
     * @param period the period string
     */
    public void setPeriod(String period) {
        putValue(CommandOptions.period, period);
    }

    /**
     * Returns the base date string (ISO 8601 date, e.g. "2026-10-29").
     * @return the base date string
     */
    public String getBaseDate() {
        return getString(baseDate);
    }

    /**
     * Sets the base date string.
     * @param baseDate the base date string
     */
    public void setBaseDate(String baseDate) {
        putValue(CommandOptions.baseDate, baseDate);
    }

    /**
     * Returns whether an {@code enabled} flag was specified.
     * @return {@code true} if specified, {@code false} otherwise
     */
    public boolean hasEnabled() {
        return hasValue(enabled);
    }

    /**
     * Returns the {@code enabled} flag value.
     * @return {@code true} if enabled, {@code false} otherwise
     */
    public boolean isEnabled() {
        return getBoolean(enabled, false);
    }

    /**
     * Sets the {@code enabled} flag value.
     * @param enabled {@code true} to enable, {@code false} to disable
     */
    public void setEnabled(boolean enabled) {
        putValue(CommandOptions.enabled, enabled);
    }

}
