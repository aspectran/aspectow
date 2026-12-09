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
package com.aspectran.aspectow.console.home;

import com.aspectran.aspectow.console.auth.UserInfo;
import com.aspectran.aspectow.console.cluster.NodeConsoleHelper;
import com.aspectran.aspectow.node.config.GroupInfo;
import com.aspectran.aspectow.node.manager.NodeManager;
import com.aspectran.core.activity.Translet;
import com.aspectran.core.component.bean.annotation.Action;
import com.aspectran.core.component.bean.annotation.Autowired;
import com.aspectran.core.component.bean.annotation.Component;
import com.aspectran.core.component.bean.annotation.Dispatch;
import com.aspectran.core.component.bean.annotation.Profile;
import com.aspectran.core.component.bean.annotation.Request;
import com.aspectran.web.activity.response.RestResponse;
import com.aspectran.web.support.rest.response.SuccessResponse;
import org.jspecify.annotations.NonNull;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

/**
 * Activity for the home page of the Aspectow Management Console.
 */
@Component("/")
@Profile("[console.ui, console.custom-ui]")
public class HomeActivity {

    private final NodeManager nodeManager;

    private final NodeConsoleHelper nodeConsoleHelper;

    /**
     * Constructs a new {@code HomeActivity} with the specified node manager and node console helper.
     * @param nodeManager the node manager
     * @param nodeConsoleHelper the node console helper
     */
    @Autowired
    public HomeActivity(NodeManager nodeManager, NodeConsoleHelper nodeConsoleHelper) {
        this.nodeManager = nodeManager;
        this.nodeConsoleHelper = nodeConsoleHelper;
    }

    /**
     * Initializes the home page model for the SPA view.
     * @param translet the current translet
     * @return REST response containing the initial model
     */
    @Request("/home/init")
    public RestResponse initHome(@NonNull Translet translet) {
        return new SuccessResponse(createHomeModel(translet)).ok();
    }

    /**
     * Renders the home page of the Aspectow Management Console.
     * @param translet the current translet
     * @return the model map containing attributes for rendering the home page
     */
    @Request("/")
    @Dispatch("home/home")
    @Action("page")
    public Map<String, Object> home(@NonNull Translet translet) {
        return createHomeModel(translet);
    }

    @NonNull
    private Map<String, Object> createHomeModel(@NonNull Translet translet) {
        String clusterMode = nodeManager.getClusterConfig().getMode();
        List<Map<String, Object>> nodes = nodeConsoleHelper.getNodes(false);

        UserInfo userInfo = translet.hasSessionAdapter()
                ? translet.getSessionAdapter().getAttribute(UserInfo.USERINFO_KEY) : null;
        boolean canViewMonitoring = (userInfo != null && (userInfo.hasPermission("MONITOR_VIEW")
                || userInfo.hasRole("SUPER_ADMIN") || userInfo.hasRole("ADMIN") || userInfo.hasRole("DEMO")));
        boolean canViewClusterNodes = (userInfo != null && (userInfo.hasRole("SUPER_ADMIN")
                || userInfo.hasRole("ADMIN") || userInfo.hasRole("DEMO")));
        boolean canViewGovernance = (userInfo != null && (userInfo.hasPermission("USER_MANAGE")
                || userInfo.hasRole("SUPER_ADMIN") || userInfo.hasRole("DEMO")));

        Map<String, Object> model = new HashMap<>();
        model.put("title", "Aspectow Console");
        model.put("headline", "Aspectow Management Console");
        model.put("include", "home");
        model.put("style", "dashboard-page");
        model.put("clusterMode", clusterMode);
        model.put("myNodeId", nodeManager.getNodeId());
        model.put("nodes", nodes);
        model.put("permissions", Map.of(
            "canViewMonitoring", canViewMonitoring,
            "canViewClusterNodes", canViewClusterNodes,
            "canViewGovernance", canViewGovernance
        ));

        if (nodeManager.getClusterConfig().isGatewayMode()) {
            List<GroupInfo> groupInfos = nodeManager.getGroupInfoList();
            if (groupInfos != null && !groupInfos.isEmpty()) {
                List<Map<String, Object>> groups = new ArrayList<>();
                for (GroupInfo groupInfo : groupInfos) {
                    Map<String, Object> groupMap = new HashMap<>();
                    groupMap.put("id", groupInfo.getId());
                    groupMap.put("title", groupInfo.getTitle());
                    groups.add(groupMap);
                }
                model.put("groups", groups);

                Map<String, List<Map<String, Object>>> groupedNodes = nodes.stream()
                        .filter(n -> n.get("group") != null)
                        .collect(Collectors.groupingBy(n -> (String) n.get("group")));
                model.put("groupedNodes", groupedNodes);
            }
        }
        return model;
    }

}
