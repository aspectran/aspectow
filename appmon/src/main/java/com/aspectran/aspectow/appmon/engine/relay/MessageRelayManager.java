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

import com.aspectran.aspectow.appmon.engine.config.SqlProfilingConfig;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterManager;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterType;
import com.aspectran.aspectow.appmon.engine.exporter.event.activity.SqlTextNormalizer;
import com.aspectran.aspectow.node.config.NodeInfo;
import com.aspectran.aspectow.node.manager.NodeManager;
import com.aspectran.aspectow.node.manager.NodeMessagePublisher;
import com.aspectran.aspectow.node.manager.NodeRegistry;
import com.aspectran.utils.Assert;
import com.aspectran.utils.StringUtils;
import com.aspectran.utils.json.JsonBuilder;
import com.aspectran.utils.json.JsonParser;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;

import static com.aspectran.aspectow.appmon.engine.relay.CommandOptions.COMMAND_SET_LOG_ENABLED;
import static com.aspectran.aspectow.appmon.engine.relay.CommandOptions.COMMAND_SET_SQL_CAPTURE_ALL;
import static com.aspectran.aspectow.appmon.engine.relay.CommandOptions.COMMAND_SET_SQL_CAPTURE_PARAMS;
import static com.aspectran.aspectow.appmon.engine.relay.CommandOptions.COMMAND_SET_SQL_ENABLED;
import static com.aspectran.aspectow.appmon.engine.relay.CommandOptions.COMMAND_SUBSCRIBE;
import static com.aspectran.aspectow.appmon.engine.relay.CommandOptions.COMMAND_UNSUBSCRIBE;

/**
 * Manages all {@link MessageRelayer} and {@link ExporterManager} apps.
 * This class is a central hub for handling client sessions (subscribe/release),
 * collecting messages from exporters, and relaying them to clients.
 *
 * <p>Created: 2025-02-12</p>
 */
public class MessageRelayManager {

    private static final Logger logger = LoggerFactory.getLogger(MessageRelayManager.class);

    public static final String CATEGORY_APPMON = "appmon";

    private static final char DELIMITER = ':';

    private final Map<String, MessageRelayer> sessionRelayerMap = new ConcurrentHashMap<>();

    private final List<ExporterManager> exporterManagers = new CopyOnWriteArrayList<>();

    private final SubscriptionRegistry subscriptionRegistry = new SubscriptionRegistry();

    private final Map<String, Boolean> sqlEnabledOverrides = new ConcurrentHashMap<>();

    private final Map<String, Boolean> logEnabledOverrides = new ConcurrentHashMap<>();

    private final Map<String, Long> sqlCaptureAllExpiries = new ConcurrentHashMap<>();

    private final Map<String, Long> sqlCaptureParamsExpiries = new ConcurrentHashMap<>();

    private final Map<String, ScheduledFuture<?>> captureExpiryTasks = new ConcurrentHashMap<>();

    private volatile ScheduledExecutorService captureExpiryExecutor;

    private final String nodeId;

    private final String groupId;

    private final NodeRegistry nodeRegistry;

    private final NodeMessagePublisher messagePublisher;

    /**
     * Instantiates a new MessageRelayManager.
     * @param nodeManager the node manager
     */
    public MessageRelayManager(@NonNull NodeManager nodeManager) {
        this.nodeId = nodeManager.getNodeId();
        this.groupId = nodeManager.getGroupId();
        this.nodeRegistry = nodeManager.getNodeRegistry();
        this.messagePublisher = nodeManager.getNodeMessagePublisher();
    }

    /**
     * Returns the node registry used for tracking active nodes in the cluster.
     * @return the node registry
     */
    public NodeRegistry getNodeRegistry() {
        return nodeRegistry;
    }

    /**
     * Returns the current node's identifier.
     * @return the node ID
     */
    public String getNodeId() {
        return nodeId;
    }

    /**
     * Returns the group identifier that this node belongs to.
     * @return the group ID
     */
    public String getGroupId() {
        return groupId;
    }

    /**
     * Checks if the given node ID matches this node's ID.
     * @param targetNodeId the node ID to compare
     * @return true if targetNodeId is equal to this node's ID, false otherwise
     */
    public boolean isSameNode(String targetNodeId) {
        return (targetNodeId != null && targetNodeId.equals(nodeId));
    }

    /**
     * Checks if the manager is running in gateway mode.
     * @return {@code true} if in gateway mode, {@code false} otherwise
     */
    public boolean isGatewayMode() {
        return (messagePublisher != null);
    }

    /**
     * Registers a new client session with its corresponding message relayer.
     * @param sessionId the session identifier
     * @param messageRelayer the message relayer handling the session
     */
    public void registerSession(String sessionId, MessageRelayer messageRelayer) {
        sessionRelayerMap.put(sessionId, messageRelayer);
    }

    /**
     * Unregisters a client session.
     * @param sessionId the session identifier to unregister
     */
    public void unregisterSession(String sessionId) {
        sessionRelayerMap.remove(sessionId);
    }

    /**
     * Adds an exporter manager to this manager.
     * @param exporterManager the exporter manager to add
     */
    public void addExporterManager(ExporterManager exporterManager) {
        exporterManagers.add(exporterManager);
    }

    private void startExporters(String appId) {
        Assert.hasText(appId, "appId must not be null or empty");
        Boolean sqlOverride = sqlEnabledOverrides.get(appId);
        Boolean logOverride = logEnabledOverrides.get(appId);
        boolean captureAllActive = isSqlCaptureAllActive(appId);
        boolean captureParamsActive = isSqlCaptureParamsActive(appId);
        for (ExporterManager exporterManager : exporterManagers) {
            if (exporterManager.getAppId().equals(appId)) {
                if (sqlOverride != null && exporterManager.getExporterType() == ExporterType.EVENT) {
                    exporterManager.setSqlEnabled(sqlOverride);
                }
                if (exporterManager.getExporterType() == ExporterType.EVENT) {
                    if (captureAllActive) {
                        exporterManager.setSqlCaptureAll(true);
                    }
                    if (captureParamsActive) {
                        exporterManager.setSqlCaptureParams(true);
                    }
                }
                if (logOverride != null && exporterManager.getExporterType() == ExporterType.LOG) {
                    exporterManager.setLogEnabled(logOverride);
                }
                exporterManager.start();
            }
        }
    }

    @Nullable
    public Boolean getSqlEnabledOverride(String appId) {
        return (appId != null ? sqlEnabledOverrides.get(appId) : null);
    }

    @Nullable
    public Boolean getLogEnabledOverride(String appId) {
        return (appId != null ? logEnabledOverrides.get(appId) : null);
    }

    public boolean isSqlCaptureAllActive(String appId) {
        return isCaptureActive(sqlCaptureAllExpiries, appId);
    }

    public boolean isSqlCaptureParamsActive(String appId) {
        return isCaptureActive(sqlCaptureParamsExpiries, appId);
    }

    public long getSqlCaptureAllExpiry(String appId) {
        return getCaptureExpiry(sqlCaptureAllExpiries, appId);
    }

    public long getSqlCaptureParamsExpiry(String appId) {
        return getCaptureExpiry(sqlCaptureParamsExpiries, appId);
    }

    private boolean isCaptureActive(@NonNull Map<String, Long> map, @Nullable String appId) {
        return getCaptureExpiry(map, appId) > 0L;
    }

    private long getCaptureExpiry(@NonNull Map<String, Long> map, @Nullable String appId) {
        if (appId == null) {
            return 0L;
        }
        Long until = map.get(appId);
        if (until == null || until <= 0L) {
            return 0L;
        }
        if (System.currentTimeMillis() >= until) {
            map.remove(appId, until);
            return 0L;
        }
        return until;
    }

    /**
     * Updates the runtime SQL profiling enabled state for the specified application,
     * propagating the change to cluster worker nodes in gateway mode and notifying
     * connected dashboard clients.
     * @param appId the application ID
     * @param enabled {@code true} to enable, {@code false} to disable
     */
    public synchronized void setSqlEnabled(String appId, boolean enabled) {
        if (!StringUtils.hasText(appId)) {
            return;
        }
        setSqlEnabledLocally(appId, enabled);
        if (isGatewayMode()) {
            CommandOptions commandOptions = new CommandOptions();
            commandOptions.setCommand(COMMAND_SET_SQL_ENABLED);
            commandOptions.setNodeId(getNodeId());
            commandOptions.setAppId(appId);
            commandOptions.setEnabled(enabled);
            for (NodeInfo nodeInfo : nodeRegistry.getNodes()) {
                if (!isSameNode(nodeInfo.getId())) {
                    publishControl(nodeInfo.getId(), commandOptions);
                }
            }
        }
        broadcast(getNodeId() + "::app:sql:" + appId + ":" + enabled);
    }

    /**
     * Applies the SQL profiling enabled state locally without re-broadcasting.
     * @param appId the application ID
     * @param enabled {@code true} to enable, {@code false} to disable
     */
    public synchronized void setSqlEnabledLocally(String appId, boolean enabled) {
        if (!StringUtils.hasText(appId)) {
            return;
        }
        sqlEnabledOverrides.put(appId, enabled);
        if (!enabled) {
            cancelCaptureExpiry("sqlAll:" + appId);
            cancelCaptureExpiry("sqlParams:" + appId);
            sqlCaptureAllExpiries.remove(appId);
            sqlCaptureParamsExpiries.remove(appId);
        }
        for (ExporterManager exporterManager : exporterManagers) {
            if (exporterManager.getAppId().equals(appId) &&
                    exporterManager.getExporterType() == ExporterType.EVENT) {
                exporterManager.setSqlEnabled(enabled);
            }
        }
    }

    /**
     * Enables or disables temporary capture-all SQL tracing for the specified application
     * with automatic TTL expiration, propagating the state across gateway cluster nodes.
     * @param appId the application ID
     * @param enabled {@code true} to enable, {@code false} to disable
     */
    public synchronized void setSqlCaptureAll(String appId, boolean enabled) {
        setSqlCaptureMode(appId, enabled, false);
    }

    /**
     * Applies temporary capture-all SQL tracing state locally without re-broadcasting.
     * @param appId the application ID
     * @param enabled {@code true} to enable, {@code false} to disable
     * @return the expiration epoch time in millis if enabled, or {@code 0L} if disabled
     */
    public synchronized long setSqlCaptureAllLocally(String appId, boolean enabled) {
        return applySqlCaptureModeLocally(appId, enabled, false);
    }

    /**
     * Enables or disables temporary SQL bind parameter capture for the specified application
     * with automatic TTL expiration, propagating the state across gateway cluster nodes.
     * @param appId the application ID
     * @param enabled {@code true} to enable, {@code false} to disable
     */
    public synchronized void setSqlCaptureParams(String appId, boolean enabled) {
        setSqlCaptureMode(appId, enabled, true);
    }

    /**
     * Applies temporary SQL bind parameter capture state locally without re-broadcasting.
     * @param appId the application ID
     * @param enabled {@code true} to enable, {@code false} to disable
     * @return the expiration epoch time in millis if enabled, or {@code 0L} if disabled
     */
    public synchronized long setSqlCaptureParamsLocally(String appId, boolean enabled) {
        return applySqlCaptureModeLocally(appId, enabled, true);
    }

    private void setSqlCaptureMode(String appId, boolean enabled, boolean paramsMode) {
        if (!StringUtils.hasText(appId)) {
            return;
        }
        long expiresAt = applySqlCaptureModeLocally(appId, enabled, paramsMode);
        String feature = (paramsMode ? "sqlParams" : "sqlAll");
        String taskKey = feature + ":" + appId;
        cancelCaptureExpiry(taskKey);
        if (enabled && expiresAt > 0L) {
            scheduleCaptureExpiry(taskKey, appId, expiresAt, paramsMode);
        }
        if (isGatewayMode()) {
            CommandOptions commandOptions = new CommandOptions();
            commandOptions.setCommand(paramsMode ? COMMAND_SET_SQL_CAPTURE_PARAMS : COMMAND_SET_SQL_CAPTURE_ALL);
            commandOptions.setNodeId(getNodeId());
            commandOptions.setAppId(appId);
            commandOptions.setEnabled(enabled);
            for (NodeInfo nodeInfo : nodeRegistry.getNodes()) {
                if (!isSameNode(nodeInfo.getId())) {
                    publishControl(nodeInfo.getId(), commandOptions);
                }
            }
        }
        broadcast(getNodeId() + "::app:" + feature + ":" + appId + ":" + enabled + ":" + expiresAt);
    }

    private long applySqlCaptureModeLocally(String appId, boolean enabled, boolean paramsMode) {
        if (!StringUtils.hasText(appId)) {
            return 0L;
        }
        Map<String, Long> expiryMap = (paramsMode ? sqlCaptureParamsExpiries : sqlCaptureAllExpiries);
        long maxExpiresAt = 0L;
        for (ExporterManager exporterManager : exporterManagers) {
            if (exporterManager.getAppId().equals(appId) &&
                    exporterManager.getExporterType() == ExporterType.EVENT) {
                long until = (paramsMode
                        ? exporterManager.setSqlCaptureParams(enabled)
                        : exporterManager.setSqlCaptureAll(enabled));
                if (until > maxExpiresAt) {
                    maxExpiresAt = until;
                }
            }
        }
        if (enabled) {
            if (maxExpiresAt <= 0L) {
                maxExpiresAt = System.currentTimeMillis() +
                        (SqlProfilingConfig.DEFAULT_CAPTURE_DURATION_SECONDS * 1000L);
            }
            expiryMap.put(appId, maxExpiresAt);
            return maxExpiresAt;
        } else {
            expiryMap.remove(appId);
            return 0L;
        }
    }

    private void scheduleCaptureExpiry(String taskKey, String appId, long expiresAt, boolean paramsMode) {
        long delayMs = Math.max(1000L, expiresAt - System.currentTimeMillis());
        ScheduledFuture<?> future = getCaptureExpiryExecutor().schedule(() -> {
            long currentUntil = (paramsMode ? sqlCaptureParamsExpiries : sqlCaptureAllExpiries)
                    .getOrDefault(appId, 0L);
            if (currentUntil == expiresAt) {
                if (paramsMode) {
                    setSqlCaptureParams(appId, false);
                } else {
                    setSqlCaptureAll(appId, false);
                }
            }
        }, delayMs, TimeUnit.MILLISECONDS);
        captureExpiryTasks.put(taskKey, future);
    }

    private void cancelCaptureExpiry(String taskKey) {
        ScheduledFuture<?> prev = captureExpiryTasks.remove(taskKey);
        if (prev != null) {
            prev.cancel(false);
        }
    }

    private ScheduledExecutorService getCaptureExpiryExecutor() {
        ScheduledExecutorService exec = this.captureExpiryExecutor;
        if (exec == null) {
            synchronized (this) {
                exec = this.captureExpiryExecutor;
                if (exec == null) {
                    exec = Executors.newSingleThreadScheduledExecutor(r -> {
                        Thread t = new Thread(r, "appmon-sql-capture-expiry");
                        t.setDaemon(true);
                        return t;
                    });
                    this.captureExpiryExecutor = exec;
                }
            }
        }
        return exec;
    }

    /**
     * Updates the runtime log streaming enabled state for the specified application,
     * propagating the change to cluster worker nodes in gateway mode and notifying
     * connected dashboard clients.
     * @param appId the application ID
     * @param enabled {@code true} to enable, {@code false} to disable
     */
    public synchronized void setLogEnabled(String appId, boolean enabled) {
        if (!StringUtils.hasText(appId)) {
            return;
        }
        setLogEnabledLocally(appId, enabled);
        if (isGatewayMode()) {
            CommandOptions commandOptions = new CommandOptions();
            commandOptions.setCommand(COMMAND_SET_LOG_ENABLED);
            commandOptions.setNodeId(getNodeId());
            commandOptions.setAppId(appId);
            commandOptions.setEnabled(enabled);
            for (NodeInfo nodeInfo : nodeRegistry.getNodes()) {
                if (!isSameNode(nodeInfo.getId())) {
                    publishControl(nodeInfo.getId(), commandOptions);
                }
            }
        }
        broadcast(getNodeId() + "::app:log:" + appId + ":" + enabled);
    }

    /**
     * Applies the log streaming enabled state locally without re-broadcasting.
     * @param appId the application ID
     * @param enabled {@code true} to enable, {@code false} to disable
     */
    public synchronized void setLogEnabledLocally(String appId, boolean enabled) {
        if (!StringUtils.hasText(appId)) {
            return;
        }
        logEnabledOverrides.put(appId, enabled);
        for (ExporterManager exporterManager : exporterManagers) {
            if (exporterManager.getAppId().equals(appId) &&
                    exporterManager.getExporterType() == ExporterType.LOG) {
                exporterManager.setLogEnabled(enabled);
            }
        }
    }

    private void stopExporters(String appId) {
        Assert.hasText(appId, "appId must not be null or empty");
        for (ExporterManager exporterManager : exporterManagers) {
            if (exporterManager.getAppId().equals(appId)) {
                exporterManager.stop();
            }
        }
    }

    /**
     * Handles the event when a new node joins the cluster.
     * If the joining node is not the current node, it serializes its information and relays it locally.
     * @param info the metadata of the joined node
     */
    public void nodeJoined(@NonNull NodeInfo info) {
        if (!isSameNode(info.getId())) {
            JsonBuilder jsonBuilder = new JsonBuilder()
                    .nullWritable(false)
                    .prettyPrint(false)
                    .put(info);
            doRelayLocally(info.getId() + "::node:joined:" + jsonBuilder.toString(), info.getId());
            if (isGatewayMode()) {
                resubscribeJoinedNode(info.getId());
            }
        }
    }

    private synchronized void resubscribeJoinedNode(String targetNodeId) {
        for (Map.Entry<String, MessageRelayer> entry : sessionRelayerMap.entrySet()) {
            String sessionId = entry.getKey();
            MessageRelayer relayer = entry.getValue();
            RelaySession session = relayer.findRelaySession(sessionId);
            if (session != null && session.isValid()) {
                String subscribedNodeId = session.getSubscribedNodeId();
                if (subscribedNodeId == null || subscribedNodeId.equals(targetNodeId)) {
                    String[] subscribedApps = session.getSubscribedApps();
                    if (subscribedApps != null && subscribedApps.length > 0) {
                        CommandOptions commandOptions = new CommandOptions();
                        commandOptions.setCommand(COMMAND_SUBSCRIBE);
                        commandOptions.setNodeId(getNodeId());
                        commandOptions.setSessionId(session.getId());
                        commandOptions.setTimeZone(session.getTimeZone());
                        for (String appId : subscribedApps) {
                            commandOptions.setAppId(appId);
                            publishControl(targetNodeId, commandOptions);
                        }
                    }
                }
            }
        }
        for (Map.Entry<String, Boolean> entry : sqlEnabledOverrides.entrySet()) {
            CommandOptions cmd = new CommandOptions();
            cmd.setCommand(COMMAND_SET_SQL_ENABLED);
            cmd.setNodeId(getNodeId());
            cmd.setAppId(entry.getKey());
            cmd.setEnabled(entry.getValue());
            publishControl(targetNodeId, cmd);
        }
        for (String appId : sqlCaptureAllExpiries.keySet()) {
            if (isSqlCaptureAllActive(appId)) {
                CommandOptions cmd = new CommandOptions();
                cmd.setCommand(COMMAND_SET_SQL_CAPTURE_ALL);
                cmd.setNodeId(getNodeId());
                cmd.setAppId(appId);
                cmd.setEnabled(true);
                publishControl(targetNodeId, cmd);
            }
        }
        for (String appId : sqlCaptureParamsExpiries.keySet()) {
            if (isSqlCaptureParamsActive(appId)) {
                CommandOptions cmd = new CommandOptions();
                cmd.setCommand(COMMAND_SET_SQL_CAPTURE_PARAMS);
                cmd.setNodeId(getNodeId());
                cmd.setAppId(appId);
                cmd.setEnabled(true);
                publishControl(targetNodeId, cmd);
            }
        }
        for (Map.Entry<String, Boolean> entry : logEnabledOverrides.entrySet()) {
            CommandOptions cmd = new CommandOptions();
            cmd.setCommand(COMMAND_SET_LOG_ENABLED);
            cmd.setNodeId(getNodeId());
            cmd.setAppId(entry.getKey());
            cmd.setEnabled(entry.getValue());
            publishControl(targetNodeId, cmd);
        }
    }

    /**
     * Handles the event when a node's status changes in the cluster.
     * If the node is not the current node, it serializes its updated information and relays it locally.
     * @param info the updated metadata of the node
     */
    public void nodeStatusChanged(@NonNull NodeInfo info) {
        if (!isSameNode(info.getId())) {
            JsonBuilder jsonBuilder = new JsonBuilder()
                    .nullWritable(false)
                    .prettyPrint(false)
                    .put(info);
            doRelayLocally(info.getId() + "::node:statusChanged:" + jsonBuilder.toString(), info.getId());
        }
    }

    /**
     * Handles the event when a node leaves the cluster.
     * If the leaving node is not the current node, it relays the event locally.
     * @param nodeId the ID of the node that left
     */
    public void nodeLeft(String nodeId) {
        if (!isSameNode(nodeId)) {
            doRelayLocally(nodeId + "::node:left", nodeId);
            if (isGatewayMode()) {
                Set<String> affectedApps = subscriptionRegistry.removeRemoteSubscriptions(nodeId);
                for (String appId : affectedApps) {
                    if (!subscriptionRegistry.isAppInUse(appId)) {
                        stopExporters(appId);
                    }
                }
            }
        }
    }

    /**
     * Relays a message locally and, in gateway mode, publishes it to the cluster broadcast channel.
     * @param message the message to publish
     */
    public void broadcast(String message) {
        doRelayLocally(message, getNodeId());
        if (isGatewayMode()) {
            publishClusterRelay(message);
        }
    }

    private void publishClusterRelay(String message) {
        if (messagePublisher != null) {
            try {
                messagePublisher.publishClusterRelay(CATEGORY_APPMON, message);
            } catch (Exception e) {
                logger.error("Failed to publish cluster relay message", e);
            }
        }
    }

    private void publishRelay(String targetNodeId, String sessionId, String message) {
        if (messagePublisher != null) {
            try {
                messagePublisher.publishRelay(CATEGORY_APPMON, targetNodeId, sessionId, message);
            } catch (Exception e) {
                logger.error("Failed to publish relay message to node {}", targetNodeId, e);
            }
        }
    }

    private void publishRelay(String targetNodeId, String sessionId, List<String> messages) {
        if (messagePublisher != null && messages != null && !messages.isEmpty()) {
            try {
                messagePublisher.publishRelay(CATEGORY_APPMON, targetNodeId, sessionId, messages);
            } catch (Exception e) {
                logger.error("Failed to publish relay messages to node {}", targetNodeId, e);
            }
        }
    }

    private void publishControl(String targetNodeId, @NonNull CommandOptions commandOptions) {
        if (messagePublisher != null) {
            try {
                messagePublisher.publishControl(CATEGORY_APPMON, targetNodeId, commandOptions.toString());
            } catch (Exception e) {
                logger.error("Failed to publish control message to node {}", targetNodeId, e);
            }
        }
    }

    /**
     * Relays a message received from the cluster broadcast channel.
     * If the message originated from this node, it is skipped because it was
     * already relayed locally when it was produced.
     * @param message the cluster relay message
     */
    public void relayFromCluster(String message) {
        Assert.notNull(message, "message must not be null");
        String messageNodeId = extractNodeId(message);
        if (!isSameNode(messageNodeId)) {
            doRelayLocally(message, messageNodeId);
        }
    }

    private void doRelayLocally(@NonNull String message, @Nullable String messageNodeId) {
        String messageAppId = extractAppId(message);
        Set<String> sessionIds;
        if (messageAppId != null) {
            sessionIds = subscriptionRegistry.getSessionsSubscribedToApp(messageAppId);
        } else {
            sessionIds = subscriptionRegistry.getAllSessionIds();
        }
        for (String sid : sessionIds) {
            MessageRelayer relayer = sessionRelayerMap.get(sid);
            if (relayer != null) {
                RelaySession session = relayer.findRelaySession(sid);
                if (session != null) {
                    relayLocally(relayer, session, message, messageNodeId, messageAppId);
                }
            }
        }
    }

    /**
     * Relays a message to all registered relayers.
     * This method does not publish the message to Redis.
     * @param message the message to relay
     */
    public void relayLocally(@NonNull String message) {
        Assert.notNull(message, "message must not be null");
        String messageNodeId = extractNodeId(message);
        doRelayLocally(message, messageNodeId);
    }

    /**
     * Relays a message to a specific session.
     * This method does not publish the message to Redis.
     * @param sessionId the target session ID
     * @param message the message to relay
     */
    public void relayLocally(@NonNull String sessionId, @NonNull String message) {
        Assert.notNull(sessionId, "sessionId must not be null");
        Assert.notNull(message, "message must not be null");
        MessageRelayer relayer = sessionRelayerMap.get(sessionId);
        if (relayer != null) {
            RelaySession session = relayer.findRelaySession(sessionId);
            if (session != null) {
                String messageNodeId = extractNodeId(message);
                String messageAppId = extractAppId(message);
                relayLocally(relayer, session, message, messageNodeId, messageAppId);
            }
        }
    }

    private void relayLocally(
            @NonNull MessageRelayer relayer, @NonNull RelaySession session, @NonNull String message,
            @Nullable String messageNodeId, @Nullable String messageAppId) {
        String subscribedNodeId = session.getSubscribedNodeId();
        if (StringUtils.hasText(subscribedNodeId) && messageNodeId != null) {
            if (!subscribedNodeId.equals(messageNodeId)) {
                return;
            }
        }
        if (messageAppId != null) {
            String focusedAppId = session.getFocusedAppId();
            if (focusedAppId != null && !focusedAppId.equals(messageAppId)) {
                message = filterUnfocusedMessage(message, messageNodeId, messageAppId);
                if (message == null) {
                    return;
                }
            }
        }
        if (session.isValid()) {
            String safeMessage = sanitizeMessageForSession(session, message);
            if (safeMessage != null) {
                relayer.relay(session, safeMessage);
            }
        }
    }

    @Nullable
    private String sanitizeMessageForSession(@NonNull RelaySession session, @NonNull String message) {
        if (!session.isDemo()) {
            return message;
        }
        if (message.contains("::app:sqlParams:")) {
            return null;
        }
        if (message.contains(":event/trace:")
                && (message.contains("\"params\"") || message.contains("\"username\""))) {
            return sanitizeSqlTraceForDemo(message);
        }
        return message;
    }

    private void sanitizeMessagesForSession(@Nullable RelaySession session, @NonNull List<String> messages) {
        if (session == null || !session.isDemo() || messages.isEmpty()) {
            return;
        }
        for (int i = messages.size() - 1; i >= 0; i--) {
            String safe = sanitizeMessageForSession(session, messages.get(i));
            if (safe == null) {
                messages.remove(i);
            } else {
                messages.set(i, safe);
            }
        }
    }

    @Nullable
    @SuppressWarnings("unchecked")
    private String sanitizeSqlTraceForDemo(@NonNull String message) {
        int jsonStart = message.indexOf('{');
        if (jsonStart == -1) {
            return null;
        }
        try {
            Object parsed = JsonParser.parse(message.substring(jsonStart));
            if (!(parsed instanceof Map<?, ?> rawRoot)) {
                return null;
            }
            Map<String, Object> root = (Map<String, Object>) rawRoot;
            root.remove("username");
            Object stmtsObj = root.get("statements");
            if (stmtsObj instanceof List<?> statements) {
                for (Object item : statements) {
                    if (item instanceof Map<?, ?> rawStmt) {
                        Map<String, Object> stmt = (Map<String, Object>) rawStmt;
                        if (stmt.remove("params") != null) {
                            Object sqlObj = stmt.get("sql");
                            if (sqlObj instanceof String sql) {
                                stmt.put("sql", SqlTextNormalizer.normalize(
                                        sql, SqlProfilingConfig.DEFAULT_MAX_SQL_LENGTH, true));
                            }
                        }
                    }
                }
            }
            String sanitizedJson = new JsonBuilder()
                    .prettyPrint(false)
                    .nullWritable(false)
                    .put(root)
                    .toString();
            return message.substring(0, jsonStart) + sanitizedJson;
        } catch (Exception e) {
            logger.warn("Failed to sanitize SQL trace for demo session; dropping trace", e);
            return null;
        }
    }

    @Nullable
    private String extractNodeId(@NonNull String message) {
        int idx = message.indexOf(DELIMITER);
        if (idx != -1) {
            String nodeId = message.substring(0, idx);
            return (!nodeId.isEmpty() ? nodeId : null);
        }
        return null;
    }

    @Nullable
    private String extractAppId(@NonNull String message) {
        int idx1 = message.indexOf(DELIMITER);
        if (idx1 != -1) {
            int idx2 = message.indexOf(DELIMITER, idx1 + 1);
            if (idx2 != -1) {
                String appId = message.substring(idx1 + 1, idx2);
                return (!appId.isEmpty() ? appId : null);
            }
        }
        return null;
    }

    @Nullable
    private String filterUnfocusedMessage(
            @NonNull String message, @Nullable String messageNodeId, @NonNull String messageAppId) {
        int idx1 = message.indexOf(DELIMITER);
        if (idx1 != -1) {
            int idx2 = message.indexOf(DELIMITER, idx1 + 1);
            if (idx2 != -1) {
                int start = idx2 + 1;
                if (message.startsWith("metric:", start) || message.startsWith("metric/", start)) {
                    return message;
                }
                if (message.startsWith("event:activity:", start)) {
                    return (messageNodeId != null ? messageNodeId : "") + DELIMITER + messageAppId + ":event:_indicate:";
                }
            }
        }
        return null;
    }

    /**
     * Handles a client subscribing to monitor apps.
     * Starts the necessary exporters for the subscribed apps.
     * @param session the client session that is subscribing
     * @param nodeId the node id of the client session
     * @param isExplicitNode whether a specific single node is designated
     * @return {@code true} if the subscription was successful, {@code false} otherwise
     */
    public synchronized boolean subscribe(@NonNull RelaySession session, String nodeId, boolean isExplicitNode) {
        if (!session.isValid()) {
            return false;
        }
        String[] subscribedApps = session.getSubscribedApps();
        if (subscribedApps == null || subscribedApps.length == 0) {
            return false;
        }
        CommandOptions commandOptions = new CommandOptions();
        commandOptions.setCommand(COMMAND_SUBSCRIBE);
        commandOptions.setNodeId(getNodeId());
        commandOptions.setSessionId(session.getId());
        commandOptions.setTimeZone(session.getTimeZone());
        for (String appId : subscribedApps) {
            if (isSameNode(nodeId) && !subscriptionRegistry.isAppInUse(appId)) {
                startExporters(appId);
            }
            if (isGatewayMode()) {
                commandOptions.setAppId(appId);
                if (isExplicitNode) {
                    if (!isSameNode(nodeId)) {
                        publishControl(nodeId, commandOptions);
                    }
                } else {
                    for (NodeInfo nodeInfo : nodeRegistry.getNodes()) {
                        if (!isSameNode(nodeInfo.getId())) {
                            publishControl(nodeInfo.getId(), commandOptions);
                        }
                    }
                }
            }
        }
        subscriptionRegistry.addLocalSubscription(session.getId(), subscribedApps);
        return true;
    }

    /**
     * Subscribes remotely to monitor an application based on the provided command options.
     * This method ensures that the necessary exporters are started for the specified app
     * and handles relaying any last known messages to the specified session, if applicable.
     * @param commandOptions the command options containing details for the remote subscription,
     *                       such as node ID, app ID, and session ID; must not be null
     */
    public synchronized void subscribeRemotely(CommandOptions commandOptions) {
        Assert.notNull(commandOptions, "Command options must not be null");
        String nodeId = commandOptions.getNodeId();
        String appId = commandOptions.getAppId();

        boolean matched = false;
        for (ExporterManager exporterManager : exporterManagers) {
            if (exporterManager.getAppId().equals(appId)) {
                matched = true;
                break;
            }
        }
        if (!matched) {
            return;
        }

        if (!subscriptionRegistry.isAppInUse(appId)) {
            startExporters(appId);
        }
        subscriptionRegistry.addRemoteSubscription(nodeId, appId);
    }

    /**
     * Handles a client releasing its monitoring session.
     * Stops exporters that are no longer being monitored by any client.
     * @param session the client session that is being released
     */
    public synchronized void unsubscribe(@NonNull RelaySession session) {
        subscriptionRegistry.removeLocalSubscription(session.getId());
        String[] subscribedApps = session.getSubscribedApps();
        if (subscribedApps != null) {
            for (String appId : subscribedApps) {
                if (!subscriptionRegistry.isAppInUse(appId)) {
                    stopExporters(appId);
                    if (isGatewayMode()) {
                        CommandOptions commandOptions = new CommandOptions();
                        commandOptions.setCommand(COMMAND_UNSUBSCRIBE);
                        commandOptions.setNodeId(getNodeId());
                        commandOptions.setAppId(appId);
                        for (NodeInfo nodeInfo : nodeRegistry.getNodes()) {
                            if (!isSameNode(nodeInfo.getId())) {
                                publishControl(nodeInfo.getId(), commandOptions);
                            }
                        }
                    }
                }
            }
        }
        session.removeSubscribedApps();
    }

    /**
     * Removes a remote subscription based on the provided command options and stops
     * exporters if the associated application is no longer in use.
     * @param commandOptions the command options containing the details of the
     *                       remote subscription to be removed; must not be null
     */
    public synchronized void unsubscribeRemotely(CommandOptions commandOptions) {
        Assert.notNull(commandOptions, "Command options must not be null");
        String nodeId = commandOptions.getNodeId();
        String appId = commandOptions.getAppId();
        subscriptionRegistry.removeRemoteSubscription(nodeId, appId);
        if (!subscriptionRegistry.isAppInUse(appId)) {
            stopExporters(appId);
        }
    }

    /**
     * Refreshes the data for a given session based on the command options.
     * If the target is the current node, it retrieves new messages locally.
     * Otherwise, in gateway mode, it forwards the refresh command to the target remote node.
     * @param session the client session requesting the refresh
     * @param commandOptions the command options indicating what data to refresh
     * @return a list of new messages if processed locally; {@code null} otherwise
     */
    @Nullable
    public List<String> refreshData(@NonNull RelaySession session, CommandOptions commandOptions) {
        Assert.notNull(commandOptions, "Command options must not be null");
        if (!commandOptions.hasTimeZone()) {
            commandOptions.setTimeZone(session.getTimeZone());
        }
        String targetNodeId = commandOptions.getNodeId();
        if (isSameNode(targetNodeId)) {
            return getNewMessages(session, commandOptions);
        }
        if (isGatewayMode()) {
            commandOptions.setNodeId(getNodeId());
            commandOptions.setSessionId(session.getId());
            publishControl(targetNodeId, commandOptions);
        }
        return null;
    }

    /**
     * Processes a data refresh request received from a remote node.
     * It collects new messages locally and publishes them back to the requesting node and session.
     * @param commandOptions the command options carrying the refresh request details
     */
    public void refreshDataRemotely(CommandOptions commandOptions) {
        Assert.notNull(commandOptions, "Command options must not be null");
        if (isGatewayMode()) {
            String fromNodeId = commandOptions.getNodeId();
            String appId = commandOptions.getAppId();
            String sessionId = commandOptions.getSessionId();
            List<String> messages = new ArrayList<>();
            collectNewMessages(appId, messages, commandOptions);
            if (sessionId != null && !messages.isEmpty()) {
                publishRelay(fromNodeId, sessionId, messages);
            }
        }
    }

    /**
     * Gets the last known messages for the apps subscribed by the session.
     * @param session the client session
     * @return a list of messages
     */
    public List<String> getLastMessages(@NonNull RelaySession session) {
        if (!session.isValid()) {
            return List.of();
        }
        List<String> messages = new ArrayList<>();
        CommandOptions commandOptions = new CommandOptions();
        commandOptions.setTimeZone(session.getTimeZone());
        String[] subscribedApps = session.getSubscribedApps();
        if (subscribedApps != null && subscribedApps.length > 0) {
            for (String appId : subscribedApps) {
                commandOptions.setAppId(appId);
                collectLastMessages(messages, commandOptions);
            }
        } else {
            collectLastMessages(messages, commandOptions);
        }
        sanitizeMessagesForSession(session, messages);
        return messages;
    }

    /**
     * Retrieves the last known messages based on the provided command options.
     * This method collects messages relevant to the specified criteria
     * and returns them as a list of strings.
     * @param commandOptions the command options specifying the criteria
     *                       for retrieving the last messages
     * @return a list of strings containing the last known messages
     */
    public List<String> getLastMessages(@NonNull CommandOptions commandOptions) {
        List<String> messages = new ArrayList<>();
        collectLastMessages(messages, commandOptions);
        return messages;
    }

    private void collectLastMessages(List<String> messages, @NonNull CommandOptions commandOptions) {
        String appId = commandOptions.getAppId();
        ExporterType targetType = commandOptions.getExporterType();
        for (ExporterManager exporterManager : exporterManagers) {
            if (targetType != null && exporterManager.getExporterType() != targetType) {
                continue;
            }
            if (appId == null || appId.equals(exporterManager.getAppId())) {
                exporterManager.collectMessages(messages, commandOptions);
            }
        }
    }

    /**
     * Gets new or changed messages based on the provided command options.
     * @param session the client session
     * @param commandOptions the command options specifying what to refresh
     * @return a list of new messages
     */
    @NonNull
    public List<String> getNewMessages(RelaySession session, @NonNull CommandOptions commandOptions) {
        String appId = commandOptions.getAppId();
        List<String> messages = new ArrayList<>();
        if (session == null || session.isValid()) {
            String[] appIds = (session != null ? session.getSubscribedApps() : null);
            if (appIds != null) {
                for (String id : appIds) {
                    if (appId == null || appId.equals(id)) {
                        collectNewMessages(id, messages, commandOptions);
                    }
                }
            } else {
                collectNewMessages(appId, messages, commandOptions);
            }
        }
        sanitizeMessagesForSession(session, messages);
        return messages;
    }

    private void collectNewMessages(String appId, List<String> messages, CommandOptions commandOptions) {
        ExporterType targetType = (commandOptions != null ? commandOptions.getExporterType() : null);
        for (ExporterManager exporterManager : exporterManagers) {
            if (targetType != null && exporterManager.getExporterType() != targetType) {
                continue;
            }
            if (appId == null || appId.equals(exporterManager.getAppId()) ||
                    (targetType == null && exporterManager.getExporterType() == ExporterType.METRIC)) {
                exporterManager.collectNewMessages(messages, commandOptions);
            }
        }
    }

    /**
     * Destroys the manager, stopping and destroying all exporters.
     */
    public void destroy() {
        for (ScheduledFuture<?> future : captureExpiryTasks.values()) {
            future.cancel(false);
        }
        captureExpiryTasks.clear();
        sqlCaptureAllExpiries.clear();
        sqlCaptureParamsExpiries.clear();
        ScheduledExecutorService exec = this.captureExpiryExecutor;
        if (exec != null) {
            exec.shutdownNow();
            this.captureExpiryExecutor = null;
        }
        for (ExporterManager exporterManager : exporterManagers) {
            exporterManager.destroy();
        }
        exporterManagers.clear();
    }

}
