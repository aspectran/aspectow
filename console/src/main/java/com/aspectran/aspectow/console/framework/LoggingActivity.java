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
package com.aspectran.aspectow.console.framework;

import com.aspectran.aspectow.console.auth.UserInfo;
import com.aspectran.aspectow.console.cluster.NodeConsoleHelper;
import com.aspectran.aspectow.node.management.commands.CommandResponseParameters;
import com.aspectran.aspectow.node.management.commands.RemoteCommandManager;
import com.aspectran.aspectow.node.management.logging.LoggingControlService;
import com.aspectran.aspectow.node.manager.NodeManager;
import com.aspectran.core.activity.Translet;
import com.aspectran.core.adapter.SessionAdapter;
import com.aspectran.core.component.bean.annotation.Action;
import com.aspectran.core.component.bean.annotation.Autowired;
import com.aspectran.core.component.bean.annotation.Bean;
import com.aspectran.core.component.bean.annotation.Component;
import com.aspectran.core.component.bean.annotation.Dispatch;
import com.aspectran.core.component.bean.annotation.Profile;
import com.aspectran.core.component.bean.annotation.Request;
import com.aspectran.core.component.bean.annotation.RequestToPost;
import com.aspectran.daemon.command.CommandParameters;
import com.aspectran.utils.StringUtils;
import com.aspectran.utils.ToStringBuilder;
import com.aspectran.utils.json.JsonParser;
import com.aspectran.web.activity.response.DefaultRestResponse;
import com.aspectran.web.activity.response.RestResponse;
import com.aspectran.web.support.rest.response.FailureResponse;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/**
 * Controller for runtime logging inspection and dynamic level management
 * across local and clustered nodes.
 *
 * <p>Created: 2026-12-29</p>
 */
@Component("/framework/logging")
@Profile("[console.ui, console.custom-ui]")
@Bean("loggingActivity")
public class LoggingActivity {

    private static final Logger logger = LoggerFactory.getLogger(LoggingActivity.class);

    private final NodeManager nodeManager;

    private final NodeConsoleHelper nodeConsoleHelper;

    private final RemoteCommandManager remoteCommandManager;

    private final LoggingControlService loggingControlService;

    @Autowired
    public LoggingActivity(Optional<NodeManager> nodeManager,
                           Optional<NodeConsoleHelper> nodeConsoleHelper,
                           Optional<RemoteCommandManager> remoteCommandManager) {
        this.nodeManager = nodeManager.orElse(null);
        this.nodeConsoleHelper = nodeConsoleHelper.orElse(null);
        this.remoteCommandManager = remoteCommandManager.orElse(null);
        this.loggingControlService = new LoggingControlService();
    }

    @Request("/")
    @Dispatch("framework/logging/viewer")
    @Action("page")
    public Map<String, Object> index(String group, String nodeId, Translet translet) {
        return createViewerModel(group, nodeId, translet);
    }

    @Request("/init")
    public RestResponse init(String group, String nodeId, Translet translet) {
        Map<String, Object> model = createViewerModel(group, nodeId, translet);
        return new DefaultRestResponse(model).ok();
    }

    @Request("/data")
    public RestResponse data(String group, String nodeId, String filter, Boolean configuredOnly) {
        boolean configured = (configuredOnly == null || configuredOnly);
        String targetNodeId = resolveTargetNodeId(group, nodeId);
        if (targetNodeId == null && StringUtils.hasText(group) && !isLocalGroup(group)) {
            return new FailureResponse()
                    .setError("error", "No active command-capable node found in group: " + group);
        }

        if (isLocalNode(targetNodeId)) {
            try {
                Map<String, Object> data = loggingControlService.inspectData(filter, configured);
                Map<String, Object> response = new LinkedHashMap<>(data);
                response.put("nodeId", targetNodeId != null ? targetNodeId : getLocalNodeId());
                return new DefaultRestResponse(response).nullWritable(true).ok();
            } catch (Exception e) {
                logger.error("Failed to inspect local logging state", e);
                return new FailureResponse().setError("error", e.getMessage());
            }
        }

        CommandParameters command = new CommandParameters()
                .setCommandName("logging")
                .setParameter("mode", "data")
                .setParameter("configuredOnly", String.valueOf(configured));
        if (StringUtils.hasText(filter)) {
            command.setParameter("filter", filter);
        }

        try {
            Map<String, Object> remoteData = executeRemoteJson(targetNodeId, command);
            Map<String, Object> response = new LinkedHashMap<>(remoteData);
            response.put("nodeId", targetNodeId);
            return new DefaultRestResponse(response).nullWritable(true).ok();
        } catch (Exception e) {
            logger.error("Failed to inspect logging state from node {}", targetNodeId, e);
            return new FailureResponse().setError("error", e.getMessage());
        }
    }

    @RequestToPost("/level")
    public RestResponse setLevel(String group,
                                 String nodeId,
                                 String scope,
                                 String loggerName,
                                 String level,
                                 Translet translet) {
        if (isReadOnly(translet)) {
            return new FailureResponse().forbidden();
        }
        if (!StringUtils.hasText(loggerName)) {
            return new FailureResponse().setError("error", "loggerName must be specified").badRequest();
        }

        CommandParameters command = new CommandParameters()
                .setCommandName("logging")
                .setParameter("mode", "set-level")
                .setParameter("loggerName", loggerName);
        if (StringUtils.hasText(level)) {
            command.setParameter("level", level);
        }

        try {
            Map<String, Object> result = applyToScope(group, nodeId, scope, command,
                    () -> loggingControlService.setLoggerLevel(loggerName, level));
            ToStringBuilder tsb = newAuditLog(translet, scope, group, nodeId)
                    .append("logger", loggerName)
                    .append("level", StringUtils.hasText(level) ? level : "INHERIT");
            logger.info(tsb.toString());
            return new DefaultRestResponse(result).nullWritable(true).ok();
        } catch (IllegalArgumentException e) {
            return new FailureResponse().setError("error", e.getMessage()).badRequest();
        } catch (Exception e) {
            logger.error("Failed to update logger level for {}", loggerName, e);
            return new FailureResponse().setError("error", e.getMessage());
        }
    }

    @RequestToPost("/reset")
    public RestResponse resetLevel(String group,
                                   String nodeId,
                                   String scope,
                                   String loggerName,
                                   Translet translet) {
        if (isReadOnly(translet)) {
            return new FailureResponse().forbidden();
        }
        if (!StringUtils.hasText(loggerName)) {
            return new FailureResponse().setError("error", "loggerName must be specified").badRequest();
        }

        CommandParameters command = new CommandParameters()
                .setCommandName("logging")
                .setParameter("mode", "reset-level")
                .setParameter("loggerName", loggerName);

        try {
            Map<String, Object> result = applyToScope(group, nodeId, scope, command,
                    () -> loggingControlService.resetLoggerLevel(loggerName));
            ToStringBuilder tsb = newAuditLog(translet, scope, group, nodeId)
                    .append("logger", loggerName)
                    .append("action", "RESET");
            logger.info(tsb.toString());
            return new DefaultRestResponse(result).nullWritable(true).ok();
        } catch (IllegalArgumentException e) {
            return new FailureResponse().setError("error", e.getMessage()).badRequest();
        } catch (Exception e) {
            logger.error("Failed to reset logger level for {}", loggerName, e);
            return new FailureResponse().setError("error", e.getMessage());
        }
    }

    @RequestToPost("/group-level")
    public RestResponse setGroupLevel(String group,
                                      String nodeId,
                                      String scope,
                                      String groupName,
                                      String loggerName,
                                      String level,
                                      Translet translet) {
        if (isReadOnly(translet)) {
            return new FailureResponse().forbidden();
        }
        if (!StringUtils.hasText(groupName) || !StringUtils.hasText(loggerName)) {
            return new FailureResponse()
                    .setError("error", "groupName and loggerName must be specified")
                    .badRequest();
        }

        CommandParameters command = new CommandParameters()
                .setCommandName("logging")
                .setParameter("mode", "set-group-level")
                .setParameter("groupName", groupName)
                .setParameter("loggerName", loggerName);
        if (StringUtils.hasText(level)) {
            command.setParameter("level", level);
        }

        try {
            Map<String, Object> result = applyToScope(group, nodeId, scope, command,
                    () -> loggingControlService.setGroupLoggerLevel(groupName, loggerName, level));
            ToStringBuilder tsb = newAuditLog(translet, scope, group, nodeId)
                    .append("loggingGroup", groupName)
                    .append("logger", loggerName)
                    .append("level", StringUtils.hasText(level) ? level : "INHERIT");
            logger.info(tsb.toString());
            return new DefaultRestResponse(result).nullWritable(true).ok();
        } catch (IllegalArgumentException e) {
            return new FailureResponse().setError("error", e.getMessage()).badRequest();
        } catch (Exception e) {
            logger.error("Failed to update group logger level for [{}] {}", groupName, loggerName, e);
            return new FailureResponse().setError("error", e.getMessage());
        }
    }

    @RequestToPost("/group-reset")
    public RestResponse resetGroup(String group,
                                   String nodeId,
                                   String scope,
                                   String groupName,
                                   Translet translet) {
        if (isReadOnly(translet)) {
            return new FailureResponse().forbidden();
        }

        CommandParameters command = new CommandParameters()
                .setCommandName("logging")
                .setParameter("mode", "reset-group");
        if (StringUtils.hasText(groupName)) {
            command.setParameter("groupName", groupName);
        }

        try {
            Map<String, Object> result = applyToScope(group, nodeId, scope, command,
                    () -> loggingControlService.resetGroupLoggerLevels(groupName));
            ToStringBuilder tsb = newAuditLog(translet, scope, group, nodeId)
                    .append("resetGroup", StringUtils.hasText(groupName) ? groupName : "ALL");
            logger.info(tsb.toString());
            return new DefaultRestResponse(result).nullWritable(true).ok();
        } catch (Exception e) {
            logger.error("Failed to reset group logger overrides for {}", groupName, e);
            return new FailureResponse().setError("error", e.getMessage());
        }
    }

    @NonNull
    private Map<String, Object> createViewerModel(String group, String nodeId, @Nullable Translet translet) {
        List<Map<String, Object>> groups = getAvailableGroups();
        List<Map<String, Object>> nodes = getAvailableNodes();
        String myNodeId = getLocalNodeId();
        String myGroupId = (nodeManager != null ? nodeManager.getGroupId() : null);
        String resolvedGroup = group;
        if (!StringUtils.hasText(resolvedGroup) && StringUtils.hasText(nodeId)) {
            for (Map<String, Object> node : nodes) {
                if (nodeId.equals(node.get("id"))) {
                    resolvedGroup = (String)node.get("group");
                    break;
                }
            }
        }
        if (!StringUtils.hasText(resolvedGroup) && !groups.isEmpty()) {
            boolean hasMyGroup = StringUtils.hasText(myGroupId) &&
                    groups.stream().anyMatch(g -> myGroupId.equals(g.get("name")));
            if (hasMyGroup) {
                resolvedGroup = myGroupId;
            } else {
                resolvedGroup = (String)groups.getFirst().get("name");
            }
        }
        String resolvedNodeId = (StringUtils.hasText(nodeId) ? nodeId : null);

        Map<String, Object> model = new LinkedHashMap<>();
        model.put("title", "Framework Logging");
        model.put("style", "logging-page");
        model.put("group", "framework-menu");
        model.put("myNodeId", myNodeId);
        model.put("myGroupId", myGroupId);
        model.put("groups", groups);
        model.put("nodes", nodes);
        model.put("selectedGroup", resolvedGroup);
        model.put("selectedNodeId", resolvedNodeId);
        model.put("readOnly", isReadOnly(translet));
        return model;
    }

    @NonNull
    private Map<String, Object> applyToScope(String group,
                                             String nodeId,
                                             String scope,
                                             @NonNull CommandParameters command,
                                             @NonNull LocalAction localAction) throws Exception {
        String normalizedScope = (StringUtils.hasText(scope) ? scope.trim().toLowerCase() :
                (StringUtils.hasText(nodeId) || !StringUtils.hasText(group) ? "node" : "group"));
        if ("node".equals(normalizedScope)) {
            String targetNodeId = resolveTargetNodeId(group, nodeId);
            if (targetNodeId == null && StringUtils.hasText(group) && !isLocalGroup(group)) {
                throw new IllegalStateException("No active command-capable node found in group: " + group);
            }
            if (isLocalNode(targetNodeId)) {
                return localAction.execute();
            }
            return executeRemoteJson(targetNodeId, command);
        }
        if (!"group".equals(normalizedScope)) {
            throw new IllegalArgumentException("Unsupported apply scope: " + normalizedScope);
        }

        List<String> targetNodes = resolveTargetNodesForBroadcast(group, nodeId);
        if (targetNodes.isEmpty()) {
            throw new IllegalStateException("No active target nodes found for scope: " + normalizedScope);
        }

        List<Map<String, Object>> results = new ArrayList<>(targetNodes.size());
        Map<String, Object> primaryData = null;
        String activeNodeId = resolveTargetNodeId(group, nodeId);

        for (String target : targetNodes) {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("nodeId", target);
            try {
                Map<String, Object> data = (isLocalNode(target) ?
                        localAction.execute() : executeRemoteJson(target, command));
                entry.put("success", true);
                if (primaryData == null || target.equals(activeNodeId)) {
                    primaryData = data;
                }
            } catch (Exception e) {
                entry.put("success", false);
                entry.put("error", e.getMessage());
            }
            results.add(entry);
        }

        Map<String, Object> response = new LinkedHashMap<>();
        if (primaryData != null) {
            response.putAll(primaryData);
        }
        response.put("broadcastResults", results);
        return response;
    }

    @NonNull
    private List<String> resolveTargetNodesForBroadcast(@Nullable String group,
                                                        @Nullable String nodeId) {
        List<Map<String, Object>> nodes = getAvailableNodes();
        if (nodes.isEmpty()) {
            String localId = getLocalNodeId();
            return (localId != null ? List.of(localId) : Collections.emptyList());
        }
        String targetGroup = group;
        if (!StringUtils.hasText(targetGroup)) {
            String effectiveNodeId = resolveTargetNodeId(null, nodeId);
            for (Map<String, Object> node : nodes) {
                if (effectiveNodeId != null && effectiveNodeId.equals(node.get("id"))) {
                    targetGroup = (String)node.get("group");
                    break;
                }
            }
            if (!StringUtils.hasText(targetGroup) && nodeManager != null) {
                targetGroup = nodeManager.getGroupId();
            }
        }

        List<String> targets = new ArrayList<>();
        for (Map<String, Object> node : nodes) {
            String id = (String)node.get("id");
            if (id == null) {
                continue;
            }
            Object status = node.get("status");
            boolean alive = (status != null && !"dead".equalsIgnoreCase(status.toString()));
            boolean hasCmd = Boolean.TRUE.equals(node.get("hasCommandManager")) || isLocalNode(id);
            if (!alive || !hasCmd) {
                continue;
            }
            boolean sameGroup = (targetGroup != null
                    ? targetGroup.equals(node.get("group"))
                    : node.get("group") == null);
            if (sameGroup) {
                targets.add(id);
            }
        }
        return targets;
    }

    @SuppressWarnings("unchecked")
    @NonNull
    private Map<String, Object> executeRemoteJson(String targetNodeId,
                                                  @NonNull CommandParameters command) throws Exception {
        if (remoteCommandManager == null) {
            throw new IllegalStateException("RemoteCommandManager is not available");
        }
        if (targetNodeId == null) {
            throw new IllegalStateException("No active target node found");
        }
        CompletableFuture<CommandResponseParameters> future =
                remoteCommandManager.executeRemote(targetNodeId, command, 10000);
        CommandResponseParameters response = future.get(10, TimeUnit.SECONDS);
        if (response.getError() != null) {
            throw new IllegalStateException(response.getError());
        }
        String json = response.getResult();
        if (json == null) {
            throw new IllegalStateException("Empty response from node: " + targetNodeId);
        }
        Object parsed = JsonParser.parse(json);
        if (parsed instanceof Map<?, ?> map) {
            return (Map<String, Object>)map;
        }
        throw new IllegalStateException("Unexpected response payload from node: " + targetNodeId);
    }

    @Nullable
    private String resolveTargetNodeId(@Nullable String group, @Nullable String nodeId) {
        if (StringUtils.hasText(nodeId)) {
            return nodeId;
        }
        if (StringUtils.hasText(group)) {
            if (isLocalGroup(group) && getLocalNodeId() != null) {
                return getLocalNodeId();
            }
            if (nodeConsoleHelper != null) {
                return nodeConsoleHelper.findRepresentativeNodeId(group);
            }
        }
        return getLocalNodeId();
    }

    private boolean isLocalGroup(@Nullable String group) {
        return (StringUtils.hasText(group) && nodeManager != null && group.equals(nodeManager.getGroupId()));
    }

    private boolean isLocalNode(@Nullable String targetNodeId) {
        if (targetNodeId == null || nodeManager == null) {
            return true;
        }
        return targetNodeId.equals(nodeManager.getNodeId());
    }

    @Nullable
    private String getLocalNodeId() {
        return (nodeManager != null ? nodeManager.getNodeId() : null);
    }

    @NonNull
    private List<Map<String, Object>> getAvailableGroups() {
        return (nodeConsoleHelper != null ? nodeConsoleHelper.getAvailableGroups() : Collections.emptyList());
    }

    @NonNull
    private List<Map<String, Object>> getAvailableNodes() {
        return (nodeConsoleHelper != null ? nodeConsoleHelper.getNodes(false) : Collections.emptyList());
    }

    private boolean isReadOnly(@Nullable Translet translet) {
        if (translet == null) {
            return false;
        }
        SessionAdapter sessionAdapter = translet.getSessionAdapter();
        if (sessionAdapter == null) {
            return false;
        }
        UserInfo userInfo = sessionAdapter.getAttribute(UserInfo.USERINFO_KEY);
        if (userInfo == null) {
            return false;
        }
        if (userInfo.hasRole("DEMO")) {
            return true;
        }
        return (!userInfo.hasRole("SUPER_ADMIN") && !userInfo.hasRole("ADMIN"));
    }

    @NonNull
    private ToStringBuilder newAuditLog(@Nullable Translet translet,
                                        @Nullable String scope,
                                        @Nullable String group,
                                        @Nullable String nodeId) {
        String actor = "unknown";
        if (translet != null && translet.getSessionAdapter() != null) {
            UserInfo userInfo = translet.getSessionAdapter().getAttribute(UserInfo.USERINFO_KEY);
            if (userInfo != null && StringUtils.hasText(userInfo.getUsername())) {
                actor = userInfo.getUsername();
            }
        }
        String resolvedNodeId = (StringUtils.hasText(nodeId) ? nodeId : getLocalNodeId());
        ToStringBuilder tsb = new ToStringBuilder("[AUDIT][LOGGING]");
        tsb.append("actor", actor);
        tsb.append("scope", StringUtils.hasText(scope) ? scope : "node");
        tsb.append("group", StringUtils.hasText(group) ? group : null);
        tsb.append("nodeId", resolvedNodeId);
        return tsb;
    }

    @FunctionalInterface
    private interface LocalAction {
        Map<String, Object> execute() throws Exception;
    }

}
