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
package com.aspectran.aspectow.appmon.engine.manager;

import com.aspectran.aspectow.appmon.engine.config.AppInfo;
import com.aspectran.aspectow.appmon.engine.config.AppInfoHolder;
import com.aspectran.aspectow.appmon.engine.config.EventInfo;
import com.aspectran.aspectow.appmon.engine.config.LogInfo;
import com.aspectran.aspectow.appmon.engine.config.PollingConfig;
import com.aspectran.aspectow.appmon.engine.config.ProfilingConfig;
import com.aspectran.aspectow.appmon.engine.config.SqlProfilingConfig;
import com.aspectran.aspectow.appmon.engine.persist.PersistManager;
import com.aspectran.aspectow.appmon.engine.relay.MessageRelayManager;
import com.aspectran.aspectow.appmon.engine.relay.remote.NodeMessageRelayHandler;
import com.aspectran.aspectow.node.config.GroupInfo;
import com.aspectran.aspectow.node.config.GroupInfoHolder;
import com.aspectran.aspectow.node.config.NodeInfo;
import com.aspectran.aspectow.node.config.NodeInfoHolder;
import com.aspectran.aspectow.node.manager.ClusterEventListener;
import com.aspectran.aspectow.node.manager.NodeManager;
import com.aspectran.aspectow.node.manager.NodeMessageProtocol;
import com.aspectran.aspectow.node.manager.NodeRegistry;
import com.aspectran.aspectow.node.manager.NodeRegistryListener;
import com.aspectran.core.activity.InstantAction;
import com.aspectran.core.activity.InstantActivitySupport;
import com.aspectran.core.adapter.ApplicationAdapter;
import com.aspectran.core.context.ActivityContext;
import io.lettuce.core.api.StatefulRedisConnection;
import io.lettuce.core.api.sync.RedisCommands;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The main manager for Aspectow AppMon.
 * This class orchestrates the entire monitoring application, including configuration,
 * exporters, persistence, and lifecycle management.
 * It also provides access to the core components of Aspectran's ActivityContext.
 *
 * <p>Created: 4/3/2024</p>
 */
public class AppMonManager extends InstantActivitySupport {

    private static final Logger logger = LoggerFactory.getLogger(AppMonManager.class);

    private final NodeManager nodeManager;

    private final NodeInfoHolder nodeInfoHolder;

    private final GroupInfoHolder groupInfoHolder;

    private final AppInfoHolder appInfoHolder;

    private final PollingConfig pollingConfig;

    private final int counterPersistInterval;

    private final MessageRelayManager messageRelayManager;

    private final PersistManager persistManager;

    private NodeMessageRelayHandler nodeMessageRelayHandler;

    private ClusterEventListener clusterEventListener;

    private NodeRegistryListener nodeRegistryListener;

    /**
     * Instantiates a new AppMonManager.
     * @param nodeManager the node manager
     * @param appInfoHolder the holder for app information
     * @param pollingConfig the polling configuration
     * @param counterPersistInterval the counter persist interval in minutes
     */
    public AppMonManager(
            @NonNull NodeManager nodeManager,
            AppInfoHolder appInfoHolder,
            PollingConfig pollingConfig,
            int counterPersistInterval) {
        this.nodeManager = nodeManager;
        this.nodeInfoHolder = nodeManager.getNodeInfoHolder();
        this.groupInfoHolder = nodeManager.getGroupInfoHolder();
        this.appInfoHolder = appInfoHolder;
        this.pollingConfig = pollingConfig;
        this.counterPersistInterval = counterPersistInterval;
        this.messageRelayManager = new MessageRelayManager(nodeManager);
        this.persistManager = new PersistManager();
    }

    @Override
    @NonNull
    public ActivityContext getActivityContext() {
        return super.getActivityContext();
    }

    @Override
    @NonNull
    public ApplicationAdapter getApplicationAdapter() {
        return super.getApplicationAdapter();
    }

    /**
     * Gets the cluster mode.
     * @return the cluster mode
     */
    public String getClusterMode() {
        return nodeManager.getClusterConfig().getMode();
    }

    /**
     * Checks if the cluster is in gateway mode.
     * @return {@code true} if in gateway mode, {@code false} otherwise
     */
    public boolean isGatewayMode() {
        return nodeManager.getClusterConfig().isGatewayMode();
    }

    /**
     * Gets the name of the current node.
     * @return the current node ID
     */
    public String getNodeId() {
        return nodeManager.getNodeId();
    }

    /**
     * Gets the name of the current node group.
     * @return the current node group name
     */
    public String getGroupId() {
        return nodeManager.getGroupId();
    }

    /**
     * Gets the polling configuration.
     * @return the polling configuration
     */
    public PollingConfig getPollingConfig() {
        return pollingConfig;
    }

    /**
     * Gets the counter persistence interval in minutes.
     * @return the interval in minutes
     */
    public int getCounterPersistInterval() {
        return counterPersistInterval;
    }

    /**
     * Gets the list of all node information.
     * @return the list of node information
     */
    public List<NodeInfo> getNodeInfoList() {
        return nodeInfoHolder.getNodeInfoList();
    }

    /**
     * Gets node information for the specified node ID.
     * In gateway mode, if not found locally, it retrieves it from the Redis registry.
     * @param nodeId the node identifier
     * @return the node information, or null if not found
     */
    public NodeInfo getNodeInfo(String nodeId) {
        if (nodeId == null) {
            return null;
        }
        NodeInfo nodeInfo = nodeInfoHolder.getNodeInfo(nodeId);
        if (nodeInfo == null && isGatewayMode()) {
            NodeRegistry nodeRegistry = nodeManager.getNodeRegistry();
            if (nodeRegistry != null) {
                nodeInfo = nodeRegistry.getNodeInfo(nodeId);
            }
        }
        return nodeInfo;
    }

    /**
     * Gets the list of instance information.
     * @return the list of instance information
     */
    public List<AppInfo> getAppInfoList() {
        return appInfoHolder.getAppInfoList();
    }

    /**
     * Gets the IDs of all instances.
     * @return an array of instance IDs
     */
    public String[] getAppIds() {
        return AppInfoHolder.extractAppIds(getAppInfoList());
    }

    /**
     * Gets the list of all application definitions in the cluster.
     * In gateway mode, this retrieves information from the Redis registry.
     * @return the list of all application definitions
     */
    public List<AppInfo> getClusterAppInfoList() {
        if (isGatewayMode()) {
            NodeRegistry nodeRegistry = nodeManager.getNodeRegistry();
            List<AppInfo> apps = new ArrayList<>();
            Map<String, String> allGroups = nodeRegistry.getAllGroups();
            for (String groupId : allGroups.keySet()) {
                Map<String, String> allApps = nodeRegistry.getAllApps(groupId);
                for (String aponData : allApps.values()) {
                    try {
                        AppInfo appInfo = new AppInfo();
                        appInfo.readFrom(aponData);
                        apps.add(appInfo);
                    } catch (Exception e) {
                        // ignore
                    }
                }
            }
            return apps;
        } else {
            return appInfoHolder.getAppInfoList();
        }
    }

    /**
     * Gets the list of all application definitions for the specified group.
     * In gateway mode, this retrieves information from the Redis registry.
     * @param groupId the group identifier
     * @return the list of application definitions for the group
     */
    public List<AppInfo> getClusterAppInfoListByGroup(String groupId) {
        if (groupId == null) {
            return Collections.emptyList();
        }
        if (isGatewayMode()) {
            NodeRegistry nodeRegistry = nodeManager.getNodeRegistry();
            if (nodeRegistry != null) {
                List<AppInfo> apps = new ArrayList<>();
                Map<String, String> allApps = nodeRegistry.getAllApps(groupId);
                for (String aponData : allApps.values()) {
                    try {
                        AppInfo appInfo = new AppInfo();
                        appInfo.readFrom(aponData);
                        apps.add(appInfo);
                    } catch (Exception e) {
                        // ignore
                    }
                }
                return apps;
            } else {
                return Collections.emptyList();
            }
        } else {
            if (groupId.equals(getGroupId())) {
                return appInfoHolder.getAppInfoList();
            } else {
                return Collections.emptyList();
            }
        }
    }

    /**
     * Gets the list of all application definitions for the group that the specified node belongs to.
     * @param nodeId the node identifier
     * @return the list of application definitions for the node's group
     */
    public List<AppInfo> getClusterAppInfoListByNode(String nodeId) {
        if (nodeId == null) {
            return Collections.emptyList();
        }
        if (isGatewayMode()) {
            NodeInfo nodeInfo = getNodeInfo(nodeId);
            if (nodeInfo != null && nodeInfo.getGroup() != null) {
                return getClusterAppInfoListByGroup(nodeInfo.getGroup());
            }
            return Collections.emptyList();
        } else {
            if (nodeId.equals(getNodeId())) {
                return appInfoHolder.getAppInfoList();
            } else {
                return Collections.emptyList();
            }
        }
    }

    /**
     * Gets the list of all group information.
     * @return the list of group information
     */
    public List<GroupInfo> getGroupInfoList() {
        if (isGatewayMode()) {
            NodeRegistry nodeRegistry = nodeManager.getNodeRegistry();
            List<GroupInfo> groups = new ArrayList<>();
            Map<String, String> allGroups = nodeRegistry.getAllGroups();
            for (String aponData : allGroups.values()) {
                try {
                    GroupInfo groupInfo = new GroupInfo();
                    groupInfo.readFrom(aponData);
                    groups.add(groupInfo);
                } catch (Exception e) {
                    // ignore
                }
            }
            return groups;
        } else {
            return List.copyOf(groupInfoHolder.getGroupInfos());
        }
    }

    /**
     * Verifies the given instance IDs against the configured instances and returns the valid ones.
     * @param appIds an array of instance IDs to verify
     * @param allAppInfoList a list of all available application definitions
     * @return an array of verified instance IDs
     */
    public String[] getVerifiedAppIds(String[] appIds, List<AppInfo> allAppInfoList) {
        return getVerifiedAppIds(appIds, allAppInfoList, false);
    }

    /**
     * Verifies the given instance IDs against the configured instances and returns the valid ones.
     * @param appIds an array of instance IDs to verify
     * @param allAppInfoList a list of all available application definitions
     * @param includeHidden whether to include hidden apps when appIds is not specified
     * @return an array of verified instance IDs
     */
    public String[] getVerifiedAppIds(String[] appIds, List<AppInfo> allAppInfoList, boolean includeHidden) {
        if (allAppInfoList == null || allAppInfoList.isEmpty()) {
            return new String[0];
        }
        List<AppInfo> infoList = new ArrayList<>(allAppInfoList.size());
        if (appIds != null && appIds.length > 0) {
            for (String id : appIds) {
                for (AppInfo info : allAppInfoList) {
                    if (info.getAppId().equals(id)) {
                        infoList.add(info);
                    }
                }
            }
        } else {
            for (AppInfo info : allAppInfoList) {
                if (includeHidden || !info.isHidden()) {
                    infoList.add(info);
                }
            }
        }
        if (!infoList.isEmpty()) {
            return AppInfoHolder.extractAppIds(infoList);
        } else {
            return new String[0];
        }
    }

    /**
     * Resolves the effective SQL profiling and log streaming enabled states for the specified
     * verified application IDs, optionally omitting sensitive capture parameters for demo sessions.
     * @param appInfoList the available application definitions
     * @param verifiedAppIds the verified application IDs to include
     * @param isDemo whether the caller is a demo session
     * @return a map of {@code appId -> toggle states}
     */
    @NonNull
    public Map<String, Map<String, Object>> getAppToggleStates(
            @Nullable List<AppInfo> appInfoList, @Nullable String[] verifiedAppIds, boolean isDemo) {
        if (appInfoList == null || appInfoList.isEmpty() || verifiedAppIds == null || verifiedAppIds.length == 0) {
            return Collections.emptyMap();
        }
        Set<String> idSet = new HashSet<>(Arrays.asList(verifiedAppIds));
        List<AppInfo> filtered = appInfoList.stream()
                .filter(app -> app.getAppId() != null && idSet.contains(app.getAppId()))
                .toList();
        Map<String, Map<String, Object>> states = getAppToggleStates(filtered);
        if (isDemo && !states.isEmpty()) {
            for (Map<String, Object> appState : states.values()) {
                appState.remove("sqlCaptureParams");
                appState.remove("sqlCaptureParamsExpiresAt");
            }
        }
        return states;
    }

    /**
     * Resolves the effective SQL profiling and log streaming enabled states per application,
     * applying any runtime toggle overrides on top of the configured defaults.
     * @param appInfoList the list of application definitions
     * @return a map of {@code appId -> { sqlEnabled?, sqlCaptureAll?, sqlCaptureAllExpiresAt?, sqlCaptureParams?, sqlCaptureParamsExpiresAt?, logEnabled?, logOverridden? }}
     */
    @NonNull
    public Map<String, Map<String, Object>> getAppToggleStates(@Nullable List<AppInfo> appInfoList) {
        if (appInfoList == null || appInfoList.isEmpty()) {
            return Collections.emptyMap();
        }
        Map<String, Map<String, Object>> states = new LinkedHashMap<>();
        for (AppInfo appInfo : appInfoList) {
            String appId = appInfo.getAppId();
            if (appId == null || states.containsKey(appId)) {
                continue;
            }
            Boolean sqlEnabled = resolveSqlEnabled(appInfo);
            Boolean logOverride = messageRelayManager.getLogEnabledOverride(appId);
            Boolean logEnabled = resolveLogEnabled(appInfo, logOverride);
            if (sqlEnabled != null || logEnabled != null) {
                Map<String, Object> appState = new LinkedHashMap<>(7);
                if (sqlEnabled != null) {
                    appState.put("sqlEnabled", sqlEnabled);
                    if (sqlEnabled) {
                        long allExpiresAt = messageRelayManager.getSqlCaptureAllExpiry(appId);
                        if (allExpiresAt > 0L) {
                            appState.put("sqlCaptureAll", Boolean.TRUE);
                            appState.put("sqlCaptureAllExpiresAt", allExpiresAt);
                        }
                        long paramsExpiresAt = messageRelayManager.getSqlCaptureParamsExpiry(appId);
                        if (paramsExpiresAt > 0L) {
                            appState.put("sqlCaptureParams", Boolean.TRUE);
                            appState.put("sqlCaptureParamsExpiresAt", paramsExpiresAt);
                        }
                    }
                }
                if (logEnabled != null) {
                    appState.put("logEnabled", logEnabled);
                    if (logOverride != null) {
                        appState.put("logOverridden", Boolean.TRUE);
                    }
                }
                states.put(appId, appState);
            }
        }
        return states;
    }

    @Nullable
    private Boolean resolveSqlEnabled(@NonNull AppInfo appInfo) {
        List<EventInfo> events = appInfo.getEventInfoList();
        if (events == null || events.isEmpty()) {
            return null;
        }
        SqlProfilingConfig configured = null;
        for (EventInfo eventInfo : events) {
            ProfilingConfig profiling = eventInfo.getProfilingConfig();
            if (profiling != null && profiling.hasSqlProfilingConfig()) {
                configured = profiling.getSqlProfilingConfig();
                break;
            }
        }
        if (configured == null) {
            return null;
        }
        Boolean override = messageRelayManager.getSqlEnabledOverride(appInfo.getAppId());
        return (override != null ? override : configured.isEnabled());
    }

    @Nullable
    private Boolean resolveLogEnabled(@NonNull AppInfo appInfo, @Nullable Boolean logOverride) {
        List<LogInfo> logs = appInfo.getLogInfoList();
        if (logs == null || logs.isEmpty()) {
            return null;
        }
        if (logOverride != null) {
            return logOverride;
        }
        for (LogInfo logInfo : logs) {
            if (logInfo.isEnabled()) {
                return true;
            }
        }
        return false;
    }

    /**
     * Gets the manager for message relayers.
     * @return the message relay manager
     */
    public MessageRelayManager getMessageRelayManager() {
        return messageRelayManager;
    }

    /**
     * Gets the manager for persistence.
     * @return the persist manager
     */
    public PersistManager getPersistManager() {
        return persistManager;
    }

    @Override
    public <V> V executeInActivity(InstantAction<V> instantAction) {
        return super.executeInActivity(instantAction);
    }

    /**
     * Gets a bean from the ActivityContext's bean registry by its ID.
     * @param id the ID of the bean
     * @param <V> the type of the bean
     * @return the bean instance
     */
    public <V> V getBean(@NonNull String id) {
        return getBeanRegistry().getBean(id);
    }

    /**
     * Gets a bean from the ActivityContext's bean registry by its type.
     * @param type the type of the bean
     * @param <V> the type of the bean
     * @return the bean instance
     */
    public <V> V getBean(Class<V> type) {
        return getBeanRegistry().getBean(type);
    }

    /**
     * Checks if a bean with the given ID exists in the ActivityContext's bean registry.
     * @param id the ID of the bean
     * @return {@code true} if the bean exists, {@code false} otherwise
     */
    public boolean containsBean(String id) {
        return getBeanRegistry().containsBean(id);
    }

    /**
     * Checks if a bean of the given type exists in the ActivityContext's bean registry.
     * @param type the type of the bean
     * @return {@code true} if the bean exists, {@code false} otherwise
     */
    public boolean containsBean(Class<?> type) {
        return getBeanRegistry().containsBean(type);
    }

    protected void setNodeMessageRelayHandler(NodeMessageRelayHandler nodeMessageRelayHandler) {
        this.nodeMessageRelayHandler = nodeMessageRelayHandler;
    }

    protected void setClusterEventListener(ClusterEventListener clusterEventListener) {
        this.clusterEventListener = clusterEventListener;
    }

    protected void setNodeRegistryListener(NodeRegistryListener nodeRegistryListener) {
        this.nodeRegistryListener = nodeRegistryListener;
    }

    /**
     * Checks if the registered applications in Redis for this group exactly match the local app info list.
     * @param nodeRegistry the node registry
     * @return true if Redis contains the exact same apps in the same order and content, false otherwise
     */
    private boolean isAppsUpToDate(NodeRegistry nodeRegistry) {
        if (nodeRegistry == null) {
            return false;
        }
        Map<String, String> registeredApps = nodeRegistry.getAllApps(getGroupId());
        List<AppInfo> myAppList = getAppInfoList();
        if (registeredApps.size() != myAppList.size()) {
            return false;
        }
        int index = 0;
        for (Map.Entry<String, String> entry : registeredApps.entrySet()) {
            AppInfo current = myAppList.get(index++);
            if (!entry.getKey().equals(current.getAppId())) {
                return false;
            }
            if (!entry.getValue().equals(current.toString())) {
                return false;
            }
        }
        return true;
    }

    /**
     * Registers application metadata to the Redis cluster registry.
     */
    protected void registerAppInfoToRedis() {
        if (isGatewayMode() && nodeManager.getRedisConnectionPool() != null && nodeManager.getRedisConnectionPool().isAvailable()) {
            NodeRegistry nodeRegistry = nodeManager.getNodeRegistry();
            if (isAppsUpToDate(nodeRegistry)) {
                if (logger.isDebugEnabled()) {
                    logger.debug("App info in Redis for group '{}' is already up to date. Skipping registration.", getGroupId());
                }
                return;
            }

            String clusterId = nodeManager.getClusterConfig().getId();
            String appsKey = NodeMessageProtocol.getAppsHashKey(clusterId, getGroupId());
            String appsOrderKey = NodeMessageProtocol.getAppsOrderKey(clusterId, getGroupId());
            try (StatefulRedisConnection<String, String> connection = nodeManager.getRedisConnectionPool().getDedicatedConnection()) {
                RedisCommands<String, String> sync = connection.sync();
                sync.multi();
                sync.del(appsKey);
                sync.del(appsOrderKey);
                for (AppInfo appInfo : getAppInfoList()) {
                    sync.hset(appsKey, appInfo.getAppId(), appInfo.toString());
                    sync.rpush(appsOrderKey, appInfo.getAppId());
                }
                sync.exec();
                logger.info("Synchronized app info to Redis: {} (Apps: {})", appsKey, getAppIds());
            } catch (Exception e) {
                if (nodeManager.getRedisConnectionPool().isAvailable()) {
                    logger.error("Failed to register app info to Redis", e);
                }
            }
        }
    }

    /**
     * Unregisters application metadata from the Redis cluster registry.
     */
    protected void unregisterAppInfoFromRedis() {
        if (isGatewayMode() && nodeManager.getRedisConnectionPool() != null && nodeManager.getRedisConnectionPool().isAvailable()) {
            NodeRegistry nodeRegistry = nodeManager.getNodeRegistry();
            if (nodeRegistry != null && nodeRegistry.hasOtherNodesInGroup(getGroupId(), getNodeId())) {
                if (logger.isDebugEnabled()) {
                    logger.debug("Skipping unregister of app info from Redis because other nodes exist in group '{}'", getGroupId());
                }
                return;
            }

            String clusterId = nodeManager.getClusterConfig().getId();
            String appsKey = NodeMessageProtocol.getAppsHashKey(clusterId, getGroupId());
            String appsOrderKey = NodeMessageProtocol.getAppsOrderKey(clusterId, getGroupId());
            try (StatefulRedisConnection<String, String> connection = nodeManager.getRedisConnectionPool().getConnection()) {
                RedisCommands<String, String> sync = connection.sync();
                sync.del(appsKey);
                sync.del(appsOrderKey);
                logger.info("Unregistered app info from Redis: {}", appsKey);
            } catch (Exception e) {
                if (nodeManager.getRedisConnectionPool().isAvailable()) {
                    logger.error("Failed to unregister app info from Redis", e);
                }
            }
        }
    }

    /**
     * Closes and releases all resources managed by this AppMonManager.
     */
    public void destroy() {
        unregisterAppInfoFromRedis();
        if (messageRelayManager != null) {
            messageRelayManager.destroy();
        }
        if (nodeMessageRelayHandler != null && nodeManager.getNodeMessageSubscriber() != null) {
            nodeManager.getNodeMessageSubscriber().removeListener(nodeMessageRelayHandler);
        }
        if (clusterEventListener != null && nodeManager.getClusterEventSubscriber() != null) {
            nodeManager.getClusterEventSubscriber().removeListener(clusterEventListener);
        }
        if (nodeRegistryListener != null && nodeManager.getNodeRegistry() != null) {
            nodeManager.getNodeRegistry().removeListener(nodeRegistryListener);
        }
    }

}
