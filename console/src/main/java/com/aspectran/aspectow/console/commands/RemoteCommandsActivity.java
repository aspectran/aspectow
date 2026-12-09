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
package com.aspectran.aspectow.console.commands;

import com.aspectran.aspectow.console.auth.UserInfo;
import com.aspectran.aspectow.console.cluster.NodeConsoleHelper;
import com.aspectran.aspectow.node.manager.NodeManager;
import com.aspectran.core.activity.Translet;
import com.aspectran.core.component.bean.annotation.Action;
import com.aspectran.core.component.bean.annotation.Autowired;
import com.aspectran.core.component.bean.annotation.Component;
import com.aspectran.core.component.bean.annotation.Dispatch;
import com.aspectran.core.component.bean.annotation.Hint;
import com.aspectran.core.component.bean.annotation.Profile;
import com.aspectran.core.component.bean.annotation.Request;
import com.aspectran.utils.StringUtils;
import com.aspectran.web.activity.response.RestResponse;
import com.aspectran.web.support.rest.response.FailureResponse;
import com.aspectran.web.support.rest.response.SuccessResponse;
import org.jspecify.annotations.NonNull;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * RemoteCommandsActivity provides views and REST API endpoints for managing
 * cluster nodes and executing remote file commands.
 *
 * <p>Created: 2026-04-16</p>
 */
@Component("/cluster/commands")
@Profile("[console.ui, console.custom-ui]")
public class RemoteCommandsActivity {

    private final NodeManager nodeManager;

    private final NodeConsoleHelper nodeConsoleHelper;

    /**
     * Constructs a new {@code RemoteCommandsActivity} with the specified
     * node manager and node console helper.
     * @param nodeManager the node manager for cluster management
     * @param nodeConsoleHelper the node console helper for cluster nodes
     */
    @Autowired
    public RemoteCommandsActivity(NodeManager nodeManager,
                                  NodeConsoleHelper nodeConsoleHelper) {
        this.nodeManager = nodeManager;
        this.nodeConsoleHelper = nodeConsoleHelper;
    }

    /**
     * Provides initial metadata and state for the remote commands view as JSON,
     * supporting client-side SPA route transitions.
     * @param translet the current translet
     * @param layout the layout name
     * @param nodeId the target node ID
     * @return a REST response containing initial remote commands state
     */
    @Request("/init")
    public RestResponse initCommands(@NonNull Translet translet, String layout, String nodeId) {
        if (!StringUtils.hasText(layout)) {
            layout = "default";
        }
        Map<String, Object> model = createCommandsModel(translet, layout, nodeId);
        return new SuccessResponse(model).ok();
    }

    /**
     * Displays the node commands page.
     * @param translet the current translet
     * @param layout the layout name
     * @param nodeId the node ID
     * @return a map of attributes for rendering the view
     */
    @Request("/")
    @Dispatch("cluster/commands")
    @Action("page")
    public Map<String, Object> commands(@NonNull Translet translet, String layout, String nodeId) {
        if (!StringUtils.hasText(layout)) {
            layout = "default";
        }
        return createCommandsModel(translet, layout, nodeId);
    }

    /**
     * Displays the node commands page as a popup.
     * @param translet the current translet
     * @param layout the layout name
     * @param nodeId the node ID
     * @return a map of attributes for rendering the view
     */
    @Request("/popup/")
    @Dispatch("cluster/commands")
    @Action("page")
    @Hint(type = "layout", value = "layout: popup")
    public Map<String, Object> commandsPopup(@NonNull Translet translet, String layout, String nodeId) {
        if (!StringUtils.hasText(layout)) {
            layout = "popup";
        }
        return createCommandsModel(translet, layout, nodeId);
    }

    @NonNull
    private Map<String, Object> createCommandsModel(@NonNull Translet translet, String layout, String nodeId) {
        String clusterMode = nodeManager.getClusterConfig().getMode();
        List<Map<String, Object>> nodes = nodeConsoleHelper.getNodes(true);
        String targetNodeId = (nodeId != null ? (nodes.stream().anyMatch(n
                -> nodeId.equals(n.get("id"))) ? nodeId : null) : null);
        if (nodeId != null && targetNodeId == null) {
            throw new IllegalArgumentException("No node found with ID: " + nodeId);
        }
        Map<String, Object> model = new HashMap<>();
        model.put("title", "Remote Commands");
        model.put("style", "commands-page");
        model.put("layout", layout);
        model.put("group", "cluster-menu");
        model.put("clusterMode", clusterMode);
        model.put("nodes", nodes);
        model.put("myNodeId", nodeManager.getNodeId());
        model.put("permissions", createPermissionsMap(translet));
        if (targetNodeId != null) {
            model.put("targetNodeId", targetNodeId);
        }
        return model;
    }

    @NonNull
    private Map<String, Boolean> createPermissionsMap(@NonNull Translet translet) {
        UserInfo userInfo = translet.hasSessionAdapter()
                ? translet.getSessionAdapter().getAttribute(UserInfo.USERINFO_KEY)
                : null;
        boolean isSuperAdmin = (userInfo != null && userInfo.hasRole("SUPER_ADMIN"));
        boolean isDemo = (userInfo != null && userInfo.hasRole("DEMO"));
        boolean canExecuteCommands = isSuperAdmin || (userInfo != null && userInfo.hasPermission("COMMAND_EXECUTE"));

        Map<String, Boolean> perms = new HashMap<>();
        perms.put("canExecuteCommands", canExecuteCommands);
        perms.put("isSuperAdmin", isSuperAdmin);
        perms.put("isDemo", isDemo);
        return perms;
    }

    /**
     * Lists all registered nodes with their current status.
     * @return the RestResponse containing a list of node information maps
     */
    @Request("/list")
    public RestResponse listNodes() {
        try {
            List<Map<String, Object>> nodes = nodeConsoleHelper.getNodes(true);
            return new SuccessResponse(nodes).ok();
        } catch (Exception e) {
            return new FailureResponse().setError("error", e.getMessage());
        }
    }

}
