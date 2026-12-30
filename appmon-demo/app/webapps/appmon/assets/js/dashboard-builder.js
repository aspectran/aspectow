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

/**
 * The builder component for the AppMon dashboard.
 * Responsible for assembling the dashboard UI based on configuration data.
 *
 * @version 4.5
 * @last-modified 2026-12-30
 */
class DashboardBuilder {
    constructor(options = {}) {
        this.options = options;
        this.options.onRenderUptime = (el, startTime) => this.renderUptime(el, startTime);
        this.uptimeMode = "uptime";
        this.uptimeTimer = null;
        this.sqlCaptureTimer = null;
        this.settings = {};
        this.clusterMode = "direct";
        this.isGatewayMode = false;
        this.isDemo = false;
        this.appStates = {};
        this.counterPersistInterval = 5;
        this.groups = [];
        this.nodes = [];
        this.apps = [];
        this.metrics = [];
        this.viewers = [];
        this.groupViewers = {};
        this.metricsViewer = new MetricsViewer();
        this.clients = [];
        this.currentGroupId = null;
        this.selectedNodeIdByGroup = {};
        this.metricsExpandedByGroup = {};
        this.currentFetchController = null;
        this.reconnectConfigSyncController = null;
        this.appStateMutationSeq = 0;
        this.eventsAbortController = null;
        this.nodeJoinedTimer = null;
        this.refreshTimer = null;
        this.refreshChartTimer = null;
        this.dateUnit = null;
        this.currentPeriod = "live";
        this.currentBaseDate = dayjs();
        this.consoleWideMode = false;
        this.observers = [];
        this.destroyed = false;
    }

    build(baseUrl, appsToSubscribe, nodeToSubscribe) {
        this.destroyed = false;
        this.baseUrl = baseUrl;
        this.appsToSubscribe = appsToSubscribe;
        this.nodeToSubscribe = nodeToSubscribe;
        this.currentGroupId = null;
        this.selectedNodeIdByGroup = {};
        this.metricsExpandedByGroup = {};
        this.dateUnit = null;
        this.currentPeriod = "live";
        this.currentBaseDate = dayjs();
        this.consoleWideMode = false;
        this.isDemo = false;
        this.appStates = {};

        if (this.currentFetchController) {
            this.currentFetchController.abort();
            this.currentFetchController = null;
        }
        if (this.reconnectConfigSyncController) {
            this.reconnectConfigSyncController.abort();
            this.reconnectConfigSyncController = null;
        }

        this.suspendMonitoring();
        this.showLoadingMessage();

        const abortController = new AbortController();
        this.currentFetchController = abortController;

        const params = new URLSearchParams();
        if (nodeToSubscribe) {
            params.append("nodeToSubscribe", nodeToSubscribe);
        }
        if (appsToSubscribe) {
            params.append("appsToSubscribe", appsToSubscribe);
        }
        const qs = params.toString();
        const url = baseUrl + "/appmon/config/data" + (qs ? "?" + qs : "");

        fetch(url, {
            method: "GET",
            headers: { "Accept": "application/json" },
            signal: abortController.signal
        })
            .then(async (response) => {
                if (response.status === 403) {
                    alert("Authentication has expired. You will be redirected to the main page.");
                    window.location.href = baseUrl;
                    return null;
                }
                if (!response.ok) {
                    throw new Error("HTTP " + response.status);
                }
                const text = await response.text();
                return text ? JSON.parse(text) : null;
            })
            .then((data) => {
                if (this.currentFetchController === abortController) {
                    this.currentFetchController = null;
                }
                if (this.destroyed || !data) {
                    return;
                }
                if (!data.nodes || !data.nodes.length || !data.appsToSubscribe || !data.apps || !data.apps.length) {
                    this.showEmptyAppMessage();
                    return;
                }
                if (appsToSubscribe) {
                    this.appsToSubscribe = data.appsToSubscribe;
                }

                this.settings = { ...data.settings };
                this.clusterMode = this.settings.clusterMode || "direct";
                this.isGatewayMode = (this.settings.clusterMode === "gateway");
                this.counterPersistInterval = this.settings.counterPersistInterval || 5;
                this.isDemo = Boolean(data.demo);
                this.appStates = data.appStates ? JSON.parse(JSON.stringify(data.appStates)) : {};
                this.groups = [];
                this.nodes = [];
                this.apps = [];
                this.viewers = [];
                this.groupViewers = {};
                this.metricsViewer.clear();
                this.clients = [];

                let index = 0;
                data.nodes.forEach(nodeInfo => {
                    if (this.nodeToSubscribe && this.nodeToSubscribe !== nodeInfo.id) {
                        return;
                    }
                    const isOffline = (nodeInfo.status && nodeInfo.status.toLowerCase() === "offline");
                    const node = {
                        ...nodeInfo,
                        index: index++,
                        active: false,
                        alive: !isOffline,
                        primary: false,
                        subscribed: false,
                        subscribeAttempts: 0
                    };
                    node.endpoint.mode = node.endpoint.mode || "auto";
                    node.endpoint.path = baseUrl + node.endpoint.path;
                    node.endpoint.token = data.token;
                    this.nodes.push(node);
                    this.viewers[node.index] = new DashboardViewer(this.counterPersistInterval * 60, this.options);
                    console.log(index, "node", node);
                });

                // Assign group-specific logical numbers to each node
                const groupNodeCounts = {};
                this.nodes.forEach(node => {
                    const groupId = node.group;
                    if (!groupNodeCounts[groupId]) {
                        groupNodeCounts[groupId] = 0;
                    }
                    groupNodeCounts[groupId]++;
                    node.nodeNoInGroup = groupNodeCounts[groupId];
                });

                if (data.groups) {
                    data.groups.forEach(groupInfo => {
                        if (this.nodes.some(node => node.group === groupInfo.id)) {
                            const group = { ...groupInfo, active: false };
                            if (data.myGroupId && groupInfo.id === data.myGroupId) {
                                this.groups.unshift(group);
                            } else {
                                this.groups.push(group);
                            }
                        }
                    });
                }

                // Create a Group DashboardViewer for each group
                this.groups.forEach(group => {
                    const groupViewer = new DashboardViewer(this.counterPersistInterval * 60, this.options);
                    groupViewer.setIsGroupView(true, group.id);
                    this.groupViewers[group.id] = groupViewer;
                });

                data.apps.forEach(appInfo => {
                    const app = { ...appInfo, active: false };
                    this.apps.push(app);
                    console.log("app", app);
                });

                this.clearView();
                this.buildView();
                this.bindEvents();

                // Select the initial group and app synchronously before connecting
                if (this.groups.length > 0) {
                    let initialGroupId = null;
                    if (this.nodeToSubscribe) {
                        const targetNode = data.nodes.find(n => n.id === this.nodeToSubscribe);
                        if (targetNode && targetNode.group) {
                            initialGroupId = targetNode.group;
                        }
                    }
                    if (!initialGroupId) {
                        initialGroupId = this.groups[0].id;
                    }
                    this.changeGroup(initialGroupId);
                } else {
                    this.changeApp();
                }

                if (location.hash) {
                    const appId = location.hash.substring(1);
                    const targetApp = this.apps.find(app => app.id === appId);
                    if (targetApp) {
                        if (targetApp.group && targetApp.group !== this.currentGroupId) {
                            this.changeGroup(targetApp.group);
                        }
                        this.changeApp(appId);
                    }
                }

                if (this.nodes.length) {
                    console.log("cluster mode:", this.clusterMode);
                    if (this.isGatewayMode) {
                        let initialNodeIndex = -1;
                        if (data.myNodeId) {
                            initialNodeIndex = this.nodes.findIndex(n => n.id === data.myNodeId);
                        }
                        if (initialNodeIndex === -1) {
                            initialNodeIndex = this.nodes.findIndex(n => n.alive);
                        }
                        if (initialNodeIndex === -1) {
                            initialNodeIndex = 0;
                        }
                        console.log("endpoint mode:", this.nodes[initialNodeIndex].endpoint.mode);
                        this.connect(initialNodeIndex);
                    } else {
                        this.nodes.forEach((node) => {
                            console.log("endpoint mode:", node.endpoint.mode);
                            this.connect(node.index);
                        });
                    }
                }
            })
            .catch((error) => {
                if (this.currentFetchController === abortController) {
                    this.currentFetchController = null;
                }
                if (error && error.name === "AbortError") {
                    return;
                }
                console.error("Failed to load AppMon config data:", error);
            });
    }

    rebuild() {
        if (this.nodeJoinedTimer) {
            clearTimeout(this.nodeJoinedTimer);
            this.nodeJoinedTimer = null;
        }
        this.build(this.baseUrl, this.appsToSubscribe, this.nodeToSubscribe);
    }

    configureViewerResolver(client) {
        if (!client) return;
        client.setViewerResolver((nodeId, defaultViewer) => {
            const node = this.nodes.find(n => n.id === nodeId);
            const groupId = node ? node.group : this.currentGroupId;
            const nodesInGroup = this.nodes.filter(n => n.group === groupId);

            if (nodesInGroup.length <= 1) {
                return (node ? this.viewers[node.index] : defaultViewer) || defaultViewer;
            }

            const selectedNodeId = groupId ? this.selectedNodeIdByGroup[groupId] : null;

            if (!selectedNodeId) {
                // Group View mode: route to Group DashboardViewer
                if (groupId && this.groupViewers[groupId]) {
                    return this.groupViewers[groupId];
                }
                return defaultViewer;
            }

            // Node View mode: route to the corresponding node DashboardViewer
            // (the selected node's viewer is visible, while background node viewers update their tab indicators and internal state)
            if (node) {
                return this.viewers[node.index] || defaultViewer;
            }

            return defaultViewer;
        });
    }

    connect(nodeIndex) {
        const onSubscribed = (node, primary) => {
            if (node.subscribed && node.subscribeAttempts > 0) return;
            if (primary) {
                console.log("primary connection node:", node.id);
                node.primary = true;
            }
            node.subscribed = true;
            node.subscribeAttempts++;
            console.log(node.id, "subscribe attempts:", node.subscribeAttempts);
            this.changeNodeState(node);
            if (node.subscribeAttempts === 1) {
                this.initView();
            } else {
                this.clearSessions(node.index);
                this.clearConsole(node.index);
            }
            if (node.alive) {
                this.viewers[node.index].setEnable(true);
                if (node.group && this.groupViewers[node.group]) {
                    this.groupViewers[node.group].setEnable(true);
                }
            }
            const activeApp = this.apps.find(a => a.active);
            if (activeApp) {
                this.updateVisibility(activeApp.id);
                const client = this.clients[node.index];
                if (client && client.focus && node.alive) {
                    client.focus(activeApp.id, node.id);
                }
                const groupId = this.currentGroupId;
                const nodesInGroup = this.nodes.filter(n => n.group === groupId);
                const isSingleNodeGroup = (nodesInGroup.length <= 1);
                const selectedNodeId = isSingleNodeGroup ? (nodesInGroup[0] ? nodesInGroup[0].id : null) : this.selectedNodeIdByGroup[groupId];
                const isGroupView = !isSingleNodeGroup && !selectedNodeId;

                const shouldRefresh = node.alive && (
                    (isGroupView && (!node.group || node.group === groupId)) ||
                    (!isGroupView && node.id === selectedNodeId) ||
                    (this.nodes.length === 1)
                );
                if (shouldRefresh) {
                    this.refreshData(activeApp.id, true);
                }
            }
            if (node.subscribeAttempts > 1 && (primary || this.nodes.length === 1)) {
                this.syncConfigOnReconnect();
            }
        };

        const onClosed = (node) => {
            node.subscribed = false;
            node.alive = false;
            node.primary = false;
            this.changeNodeState(node);
            this.viewers[node.index].setEnable(false);
            if (node.group && this.groupViewers[node.group]) {
                this.groupViewers[node.group].onNodeLeft(node.id);
            }
        };

        const onFailed = (node) => {
            node.alive = false;
            this.changeNodeState(node, true);
            if (node.endpoint.mode === "polling" && node.subscribeAttempts < 1) {
                const currentClient = this.clients[node.index];
                if (currentClient && currentClient.constructor.name === "PollingClient") {
                    return;
                }
                const client = this.clients[node.index];
                if (client) client.destroy();
                setTimeout(() => {
                    const currentClientAsync = this.clients[node.index];
                    if (currentClientAsync && currentClientAsync.constructor.name === "PollingClient") {
                        return;
                    }
                    const viewer = this.viewers[node.index];
                    const client = new PollingClient(node, viewer, onSubscribed, onClosed, onFailed, this.isGatewayMode);
                    client.setMetricsViewer(this.metricsViewer);
                    client.onAppStateChanged = (appId, feature, enabled, expiresAt) =>
                        this.handleAppStateChanged(appId, feature, enabled, expiresAt);
                    client.onAppStatesSynced = (states) => this.syncAppStates(states);
                    this.configureViewerResolver(client);
                    if (this.isGatewayMode) {
                        this.nodes.forEach(n => {
                            n.endpoint.mode = "polling";
                            const v = this.viewers[n.index];
                            client.addClusterViewer(n.id, v);
                            client.addClusterNode(n, (nodeObj, primaryFlag) => {
                                onSubscribed(nodeObj, primaryFlag);
                            });
                            v.setClient(client);
                            this.clients[n.index] = client;
                        });
                        client.onNodeJoined = onNodeJoined;
                        client.onNodeStatusChanged = onNodeStatusChanged;
                        client.onNodeLeft = onNodeLeft;
                        client.onRequireRebuild = onRequireRebuild;
                    } else {
                        viewer.setClient(client);
                        this.clients[node.index] = client;
                    }
                    this.updateSpeedOptionsVisibility();
                    client.start(this.appsToSubscribe, this.nodeToSubscribe);
                }, (node.index - 1) * 1000);
            }
        };

        const onNodeJoined = (node) => {
            this.groups.forEach(group => {
                if (group.id === node.group) {
                    if (this.nodeJoinedTimer) {
                        clearTimeout(this.nodeJoinedTimer);
                    }
                    this.nodeJoinedTimer = setTimeout(() => {
                        this.nodeJoinedTimer = null;
                        this.showNewNodeNotification(node.id);
                    }, 3000);
                }
            });
        };

        const onNodeStatusChanged = (node) => {
            const existing = this.nodes.find(n => n.id === node.id);
            if (existing) {
                existing.status = node.status;
                const isOffline = (node.status && node.status.toLowerCase() === "offline");
                existing.alive = !isOffline;
                this.changeNodeState(existing);
                if (existing.alive) {
                    this.viewers[existing.index].setEnable(true);
                    if (existing.group && this.groupViewers[existing.group]) {
                        this.groupViewers[existing.group].setEnable(true);
                    }
                } else {
                    this.viewers[existing.index].setEnable(false);
                    if (existing.group && this.groupViewers[existing.group]) {
                        this.groupViewers[existing.group].onNodeLeft(existing.id);
                    }
                }
            }
        };

        const onNodeLeft = (nodeId) => {
            const node = this.nodes.find(n => n.id === nodeId);
            if (node) {
                node.subscribed = false;
                node.alive = false;
                this.changeNodeState(node);
                this.viewers[node.index].setEnable(false);
                if (node.group && this.groupViewers[node.group]) {
                    this.groupViewers[node.group].onNodeLeft(nodeId);
                }
                if (!node.primary) {
                    this.viewers[node.index].printErrorMessage("Node " + nodeId + " is left");
                }
            }
        };

        const onRequireRebuild = () => {
            this.rebuild();
        };

        console.log("connecting node:", nodeIndex);

        const node = this.nodes[nodeIndex];
        if (node.subscribed) return;

        const viewer = this.viewers[nodeIndex];

        let client;
        if (node.endpoint.mode === "polling") {
            client = new PollingClient(node, viewer, onSubscribed, onClosed, onFailed, this.isGatewayMode);
        } else {
            client = new WebsocketClient(node, viewer, onSubscribed, onClosed, onFailed, this.isGatewayMode);
        }
        client.setMetricsViewer(this.metricsViewer);
        client.onAppStateChanged = (appId, feature, enabled, expiresAt) =>
            this.handleAppStateChanged(appId, feature, enabled, expiresAt);
        client.onAppStatesSynced = (states) => this.syncAppStates(states);
        this.configureViewerResolver(client);
        if (this.isGatewayMode) {
            this.nodes.forEach(n => {
                const v = this.viewers[n.index];
                client.addClusterViewer(n.id, v);
                client.addClusterNode(n, (nodeObj, primaryFlag) => {
                    onSubscribed(nodeObj, primaryFlag);
                });
                v.setClient(client);
                this.clients[n.index] = client;
            });
            client.onNodeJoined = onNodeJoined;
            client.onNodeStatusChanged = onNodeStatusChanged;
            client.onNodeLeft = onNodeLeft;
            client.onRequireRebuild = onRequireRebuild;
        } else {
            viewer.setClient(client);
            this.clients[node.index] = client;
        }
        client.start(this.appsToSubscribe, this.nodeToSubscribe);
    }

    showNewNodeNotification(nodeId) {
        const notification = document.getElementById("new-node-notification");
        if (notification) {
            const nodeIdEl = notification.querySelector(".node-id");
            if (nodeIdEl) nodeIdEl.textContent = nodeId;
            const refreshBtn = notification.querySelector(".refresh-btn");
            if (refreshBtn) {
                refreshBtn.onclick = () => {
                    notification.style.display = "none";
                    this.rebuild();
                };
            }
            notification.style.display = "";
            if (typeof notification.animate === "function") {
                notification.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease-out" });
            }
        } else {
            const result = confirm("A new node '" + nodeId + "' has joined the cluster. Would you like to refresh the dashboard?");
            if (result) {
                this.rebuild();
            }
        }
    }

    changeNode(nodeIndex) {
        const node = this.nodes[nodeIndex];
        if (!node) return;

        const nodesInGroup = this.nodes.filter(n => n.group === node.group);
        if (nodesInGroup.length <= 1) {
            // Single node in group: keep node active and trigger refresh
            node.active = true;
            this.selectedNodeIdByGroup[this.currentGroupId] = node.id;
            this.updateNodeTabs();
            const activeApp = this.apps.find(a => a.active);
            if (activeApp) {
                this.updateVisibility(activeApp.id);
                this.refreshData(activeApp.id, true);
            }
            return;
        }

        const wasActive = node.active;

        // Reset all nodes in the current group
        this.nodes.forEach(n => {
            if (n.group === this.currentGroupId) {
                n.active = false;
            }
        });

        // Toggle or exclusively activate
        if (!wasActive) {
            node.active = true;
            this.selectedNodeIdByGroup[this.currentGroupId] = node.id;
        } else {
            delete this.selectedNodeIdByGroup[this.currentGroupId];
        }

        this.updateNodeTabs();

        const activeApp = this.apps.find(a => a.active);
        if (activeApp) {
            this.updateVisibility(activeApp.id);
            this.refreshData(activeApp.id, true);
        }
    }

    scrollTabIntoView(tabEl) {
        if (!tabEl) return;
        const container = tabEl.closest(".tabs");
        if (!container || container.scrollWidth <= container.clientWidth) return;
        const tabRect = tabEl.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        if (tabRect.left < containerRect.left) {
            container.scrollTo({
                left: container.scrollLeft + (tabRect.left - containerRect.left),
                behavior: "smooth"
            });
        } else if (tabRect.right > containerRect.right) {
            container.scrollTo({
                left: container.scrollLeft + (tabRect.right - containerRect.right),
                behavior: "smooth"
            });
        }
    }

    updateNodeTabs() {
        const groupAttr = this.currentGroupId ? this.esc(this.currentGroupId) : "";
        const availableTabs = document.querySelectorAll(`.node.tabs .tabs-title[data-group-id="${groupAttr}"]`);
        for (let i = 0; i < availableTabs.length; i++) {
            availableTabs[i].classList.remove("active");
        }
        this.nodes.filter(d => d.active && d.group === this.currentGroupId).forEach(d => {
            const tabEl = document.querySelector(`.node.tabs .tabs-title[data-node-index="${d.index}"]`);
            if (tabEl) {
                tabEl.classList.add("active");
                this.scrollTabIntoView(tabEl);
            }
        });
    }

    updateVisibility(appId) {
        const groupId = this.currentGroupId;
        const nodesInGroup = this.nodes.filter(n => n.group === groupId);
        const isSingleNodeGroup = (nodesInGroup.length <= 1);
        const selectedNodeId = isSingleNodeGroup ? (nodesInGroup[0] ? nodesInGroup[0].id : null) : this.selectedNodeIdByGroup[groupId];
        const isGroupView = !isSingleNodeGroup && !selectedNodeId;

        const escGroup = groupId ? this.esc(groupId) : "";
        const escApp = appId ? this.esc(appId) : "";
        const groupSelector = `[data-group-id="${escGroup}"][data-app-id="${escApp}"]`;

        // Control Group-view DOM
        if (isGroupView) {
            this.showAll(`.event-box.group-view${groupSelector}, .charts-box.group-view${groupSelector}, .sql-traces-box.group-view${groupSelector}, .console-box.group-view${groupSelector}`);
            this.hideAll(`.sql-traces-box.group-view${groupSelector}[data-sql-disabled="true"], .console-box.group-view${groupSelector}[data-log-disabled="true"]`);
            this.hideAll(`.event-box.group-view:not(${groupSelector}), .charts-box.group-view:not(${groupSelector}), .sql-traces-box.group-view:not(${groupSelector}), .console-box.group-view:not(${groupSelector})`);

            if (this.groupViewers[groupId]) {
                this.groupViewers[groupId].setVisible(true);
                const groupConsoles = document.querySelectorAll(`.console-box.group-view${groupSelector} .console`);
                for (let i = 0; i < groupConsoles.length; i++) {
                    const consoleEl = groupConsoles[i];
                    const consoleBox = consoleEl.closest(".console-box");
                    if (consoleEl.dataset.pause !== "true" && (!consoleBox || consoleBox.dataset.logDisabled !== "true")) {
                        this.groupViewers[groupId].refreshConsole(consoleEl);
                    }
                }
                this.groupViewers[groupId].updateCanvasWidth();
            }
        } else {
            this.hideAll(".event-box.group-view, .charts-box.group-view, .sql-traces-box.group-view, .console-box.group-view");
            if (this.groupViewers[groupId]) {
                this.groupViewers[groupId].setVisible(false);
            }
        }

        // Control Node-view DOM
        this.nodes.forEach(node => {
            const isNodeVisible = (!isGroupView && node.group === groupId && (isSingleNodeGroup || node.id === selectedNodeId));
            const nodeSelector = `[data-node-index="${node.index}"][data-app-id="${escApp}"]`;
            const otherAppSelector = `[data-node-index="${node.index}"]:not([data-app-id="${escApp}"])`;

            this.hideAll(`.event-box:not(.group-view)${otherAppSelector}, .charts-box:not(.group-view)${otherAppSelector}, .sql-traces-box:not(.group-view)${otherAppSelector}, .console-box:not(.group-view)${otherAppSelector}`);
            if (isNodeVisible) {
                this.showAll(`.event-box:not(.group-view)${nodeSelector}, .charts-box:not(.group-view)${nodeSelector}, .sql-traces-box:not(.group-view)${nodeSelector}, .console-box:not(.group-view)${nodeSelector}`);
                this.hideAll(`.sql-traces-box:not(.group-view)${nodeSelector}[data-sql-disabled="true"], .console-box:not(.group-view)${nodeSelector}[data-log-disabled="true"]`);
            } else {
                this.hideAll(`.event-box:not(.group-view)${nodeSelector}, .charts-box:not(.group-view)${nodeSelector}, .sql-traces-box:not(.group-view)${nodeSelector}, .console-box:not(.group-view)${nodeSelector}`);
            }

            this.viewers[node.index].setVisible(isNodeVisible);
            if (isNodeVisible) {
                this.removeAll(`.track-box[data-node-index="${node.index}"] .bullet`);
                const nodeConsoles = document.querySelectorAll(`.console-box:not(.group-view)${nodeSelector} .console`);
                for (let i = 0; i < nodeConsoles.length; i++) {
                    const consoleEl = nodeConsoles[i];
                    const consoleBox = consoleEl.closest(".console-box");
                    if (consoleEl.dataset.pause !== "true" && (!consoleBox || consoleBox.dataset.logDisabled !== "true")) {
                        this.viewers[node.index].refreshConsole(consoleEl);
                    }
                }
                this.viewers[node.index].updateCanvasWidth();
            }
        });

        this.updateMetricsVisibility(appId);
        this.updateAppControls(appId);
    }

    isMetricsExpanded(groupId) {
        if (!groupId) groupId = this.currentGroupId;
        if (this.metricsExpandedByGroup[groupId] !== undefined) {
            return this.metricsExpandedByGroup[groupId];
        }
        const nodesInGroup = this.nodes.filter(n => n.group === groupId);
        return (nodesInGroup.length <= 4);
    }

    getGroupMetricsBars(groupId = this.currentGroupId) {
        const result = [];
        const bars = document.querySelectorAll('.node.metrics-bar[data-has-metrics="true"]');
        for (let i = 0; i < bars.length; i++) {
            const bar = bars[i];
            const nodeIdx = Number(bar.dataset.nodeIndex);
            const node = this.nodes[nodeIdx];
            if (node && node.group === groupId) {
                result.push(bar);
            }
        }
        return result;
    }

    areAllMetricsChartsExpanded(groupId = this.currentGroupId) {
        if (!this.isMetricsExpanded(groupId)) {
            return false;
        }
        const bars = this.getGroupMetricsBars(groupId);
        if (bars.length === 0) {
            return false;
        }
        return bars.every(bar => this.metricsViewer.isBarExpanded(bar));
    }

    updateMetricsChartsToggleState(groupId = this.currentGroupId) {
        const allExpanded = this.areAllMetricsChartsExpanded(groupId);
        const toggles = document.querySelectorAll(".metrics-options .metrics-charts-toggle");
        for (let i = 0; i < toggles.length; i++) {
            toggles[i].classList.toggle("on", allExpanded);
            toggles[i].setAttribute("title", allExpanded ? "Collapse all metric charts" : "Expand all metric charts");
            toggles[i].setAttribute("aria-expanded", allExpanded ? "true" : "false");
        }
    }

    updateMetricsVisibility(appId) {
        if (!appId) {
            const activeApp = this.apps.find(a => a.active);
            appId = (activeApp ? activeApp.id : null);
        }
        const groupId = this.currentGroupId;
        const nodesInGroup = this.nodes.filter(n => n.group === groupId);
        const isSingleNodeGroup = (nodesInGroup.length <= 1);
        const selectedNodeId = isSingleNodeGroup ? (nodesInGroup[0] ? nodesInGroup[0].id : null) : this.selectedNodeIdByGroup[groupId];
        const isGroupView = !isSingleNodeGroup && !selectedNodeId;

        if (isGroupView) {
            this.showAll(".metrics-options");
            const isExpanded = this.isMetricsExpanded(groupId);
            const toggles = document.querySelectorAll(".metrics-options .metrics-toggle");
            for (let i = 0; i < toggles.length; i++) {
                toggles[i].classList.toggle("on", isExpanded);
            }
            this.hideAll(".node.metrics-bar");
            if (isExpanded) {
                const bars = this.getGroupMetricsBars(groupId);
                for (let i = 0; i < bars.length; i++) {
                    const bar = bars[i];
                    this.showEl(bar);
                    this.hideAll(".app-metrics", bar);
                }
            }
            this.updateMetricsChartsToggleState(groupId);
        } else {
            this.hideAll(".metrics-options");
            this.hideAll(".node.metrics-bar");
            const targetNodeId = isSingleNodeGroup ? (nodesInGroup[0] ? nodesInGroup[0].id : null) : selectedNodeId;
            const selectedNode = this.nodes.find(n => n.id === targetNodeId && n.group === groupId);
            if (selectedNode) {
                const bar = document.querySelector(`.node.metrics-bar[data-node-index="${selectedNode.index}"][data-has-metrics="true"]`);
                if (bar) {
                    this.showEl(bar);
                    if (appId) {
                        const escApp = this.esc(appId);
                        const currentAppMetrics = bar.querySelectorAll(`.app-metrics .metric[data-app-id="${escApp}"]`);
                        this.hideAll(`.app-metrics .metric:not([data-app-id="${escApp}"])`, bar);
                        if (currentAppMetrics.length > 0) {
                            for (let i = 0; i < currentAppMetrics.length; i++) {
                                this.showEl(currentAppMetrics[i]);
                            }
                            this.showAll(".app-metrics", bar);
                        } else {
                            this.hideAll(".app-metrics", bar);
                        }
                    } else {
                        this.hideAll(".app-metrics", bar);
                    }
                }
            }
        }
        if (this.metricsViewer && typeof this.metricsViewer.refreshExpandedBars === "function") {
            this.metricsViewer.refreshExpandedBars();
        }
    }

    changeNodeState(node, errorOccurred) {
        const indicator = document.querySelector(`.node.tabs .tabs-title[data-node-index="${node.index}"] .indicator`);
        if (!indicator) return;

        const iconConnected = indicator.dataset.iconConnected || "";
        const iconDisconnected = indicator.dataset.iconDisconnected || "";
        const iconError = indicator.dataset.iconError || "";

        const toRemove = ["connected", "disconnected", "error"];
        if (iconConnected) toRemove.push(...iconConnected.split(/\s+/));
        if (iconDisconnected) toRemove.push(...iconDisconnected.split(/\s+/));
        if (iconError) toRemove.push(...iconError.split(/\s+/));
        for (let i = 0; i < toRemove.length; i++) {
            if (toRemove[i]) indicator.classList.remove(toRemove[i]);
        }

        const isOffline = (node.status && node.status.toLowerCase() === "offline");
        let classesToAdd;
        if (errorOccurred) {
            classesToAdd = [iconError, "error"];
        } else if (!isOffline && node.subscribed && node.alive) {
            classesToAdd = [iconConnected, "connected"];
        } else {
            classesToAdd = [iconDisconnected, "disconnected"];
        }
        for (let i = 0; i < classesToAdd.length; i++) {
            const cls = classesToAdd[i];
            if (cls) {
                cls.split(/\s+/).forEach(c => {
                    if (c) indicator.classList.add(c);
                });
            }
        }
    }

    changeGroup(groupId) {
        if (this.currentGroupId === groupId) return;
        this.currentGroupId = groupId;

        this.groups.forEach(group => {
            const tabTitle = document.querySelector(`.group.tabs .tabs-title[data-group-id="${this.esc(group.id)}"]`);
            if (group.id === groupId) {
                group.active = true;
                if (tabTitle) {
                    tabTitle.classList.add("active");
                    this.scrollTabIntoView(tabTitle);
                }
            } else {
                group.active = false;
                if (tabTitle) {
                    tabTitle.classList.remove("active");
                }
            }
        });

        // Filter Node Tabs
        const nodesInGroup = this.nodes.filter(n => n.group === groupId);
        let selectedNodeId = this.selectedNodeIdByGroup[groupId];
        if (nodesInGroup.length === 1) {
            selectedNodeId = nodesInGroup[0].id;
            this.selectedNodeIdByGroup[groupId] = selectedNodeId;
        }

        this.nodes.forEach(node => {
            const tab = document.querySelector(`.node.tabs .tabs-title[data-node-index="${node.index}"]`);
            if (tab) {
                tab.style.display = (!groupId || node.group === groupId) ? "" : "none";
            }
            if (selectedNodeId) {
                node.active = (node.id === selectedNodeId);
            } else {
                node.active = false; // Start in Group View mode when multiple nodes
            }
        });

        // Filter App Tabs
        this.apps.forEach(app => {
            const tab = document.querySelector(`.app.tabs .tabs-title[data-app-id="${this.esc(app.id)}"]`);
            if (tab) {
                tab.style.display = (!groupId || !app.group || app.group === groupId) ? "" : "none";
            }
        });

        // Select first available app in the new group context
        const firstAvailableApp = this.apps.find(app => {
            return !groupId || !app.group || app.group === groupId;
        });

        this.changeApp(firstAvailableApp ? firstAvailableApp.id : null);
        this.updateNodeTabs();
    }

    changeApp(appId) {
        let exists = false;
        this.apps.forEach(app => {
            if (!appId) appId = app.id;
            const tabTitle = document.querySelector(`.app.tabs .tabs-title[data-app-id="${this.esc(app.id)}"]`);
            if (app.id === appId) {
                app.active = true;
                this.showNodeApp(appId);
                this.resetDateOffsetOptions(appId);
                if (tabTitle) {
                    tabTitle.classList.add("active");
                    this.scrollTabIntoView(tabTitle);
                }
                exists = true;
                const activeNode = this.nodes.find(n => n.primary && n.alive) ||
                    this.nodes.find(n => n.alive && n.subscribed);
                if (activeNode) {
                    const client = this.clients[activeNode.index];
                    if (client && client.focus) {
                        setTimeout(() => {
                            client.focus(appId, activeNode.id);
                            this.refreshData(appId, true);
                        }, 10);
                    }
                }
            } else {
                app.active = false;
                if (tabTitle) {
                    tabTitle.classList.remove("active");
                }
            }
        });
        if (!exists && appId) return this.changeApp();
        return appId;
    }

    showNodeApp(appId) {
        this.updateVisibility(appId);
        this.updateNodeTabs();
    }

    updateSpeedOptionsVisibility() {
        const isPolling = this.nodes.some(d => d.endpoint && d.endpoint.mode === "polling") ||
            this.clients.some(c => c && c.constructor.name === "PollingClient");
        const speedOptions = document.querySelectorAll(".speed-options");
        for (let i = 0; i < speedOptions.length; i++) {
            const el = speedOptions[i];
            if (isPolling) {
                el.classList.remove("d-none", "hide");
                el.style.display = "";
            } else {
                el.classList.add("d-none");
                el.style.display = "none";
            }
        }
    }

    initView() {
        if (this.groups.length) this.showAll(".group-bar");
        this.updateSpeedOptionsVisibility();
        this.updateDateNavigator();
        this.apps.forEach(app => {
            const escApp = this.esc(app.id);
            const eventBoxes = document.querySelectorAll(`.event-box[data-app-id="${escApp}"]`);
            const chartsBoxes = document.querySelectorAll(`.charts-box[data-app-id="${escApp}"]`);
            let hasSessionBox = false;
            for (let i = 0; i < eventBoxes.length; i++) {
                if (eventBoxes[i].querySelector(".session-box.available")) {
                    hasSessionBox = true;
                    break;
                }
            }
            if (eventBoxes.length && chartsBoxes.length && !hasSessionBox) {
                for (let i = 0; i < eventBoxes.length; i++) {
                    eventBoxes[i].classList.remove("col-lg-6");
                    eventBoxes[i].classList.add("fixed-layout");
                }
                for (let i = 0; i < chartsBoxes.length; i++) {
                    chartsBoxes[i].classList.remove("col-lg-6");
                    chartsBoxes[i].classList.add("fixed-layout");
                }
            }
        });
    }

    bindEvents() {
        if (this.eventsAbortController) {
            this.eventsAbortController.abort();
        }
        this.eventsAbortController = new AbortController();
        const signal = this.eventsAbortController.signal;

        const onAll = (selector, eventName, handler) => {
            const els = document.querySelectorAll(selector);
            for (let i = 0; i < els.length; i++) {
                els[i].addEventListener(eventName, handler, { signal });
            }
        };

        onAll(".group.tabs .tabs-title.available a", "click", (e) => {
            const tab = e.currentTarget.closest(".tabs-title");
            if (tab) this.changeGroup(tab.dataset.groupId);
        });
        onAll(".node.tabs .tabs-title.available a", "click", (e) => {
            const tab = e.currentTarget.closest(".tabs-title");
            if (tab) this.changeNode(Number(tab.dataset.nodeIndex));
        });
        onAll(".app.tabs .tabs-title.available a", "click", (e) => {
            const tab = e.currentTarget.closest(".tabs-title");
            if (tab) this.changeApp(tab.dataset.appId);
        });
        onAll(".app-bar .app-controls .sql-toggle", "click", () => {
            if (this.isDemo) return;
            const activeApp = this.apps.find(a => a.active);
            if (!activeApp) return;
            const nextEnabled = !this.isAppSqlEnabled(activeApp.id);
            this.sendAppToggleCommand(activeApp.id, "sql", nextEnabled);
        });
        onAll(".app-bar .app-controls .log-toggle", "click", () => {
            if (this.isDemo) return;
            const activeApp = this.apps.find(a => a.active);
            if (!activeApp) return;
            const nextEnabled = !this.isAppLogEnabled(activeApp.id);
            this.sendAppToggleCommand(activeApp.id, "log", nextEnabled);
        });
        onAll(".date-unit-options .btn", "click", (e) => {
            const btn = e.currentTarget;
            const chartsBox = btn.closest(".charts-box");
            const appId = chartsBox ? chartsBox.dataset.appId : null;
            const period = btn.dataset.period || "live";
            this.currentPeriod = period;
            this.dateUnit = (period === "live" ? null : period);

            const chartsBoxes = document.querySelectorAll(".charts-box.available");
            for (let i = 0; i < chartsBoxes.length; i++) {
                const box = chartsBoxes[i];
                const unitBtns = box.querySelectorAll(".date-unit-options .btn");
                for (let j = 0; j < unitBtns.length; j++) {
                    unitBtns[j].classList.toggle("on", unitBtns[j].dataset.period === period);
                }
                if (period === "live") {
                    this.showAll(".date-offset-options", box);
                    this.hideAll(".date-navigator", box);
                } else {
                    this.hideAll(".date-offset-options", box);
                    this.showAll(".date-navigator", box);
                }
            }
            if (period === "live") {
                this.resetDateOffsetOptions(appId);
            } else {
                this.updateDateNavigator();
            }
            this.viewers.forEach(v => v.updateCanvasWidth());
            Object.values(this.groupViewers).forEach(v => v.updateCanvasWidth());
            this.refreshChartData(appId);
        });
        onAll(".date-offset-options .btn", "click", (e) => {
            const btn = e.currentTarget;
            if (btn.classList.contains("disabled")) return;
            const chartsBox = btn.closest(".charts-box");
            const appId = chartsBox ? chartsBox.dataset.appId : null;
            const offset = btn.dataset.offset || "";
            if (appId) {
                const dateOffsetOptions = document.querySelectorAll(`.charts-box[data-app-id="${this.esc(appId)}"] .date-offset-options`);
                for (let i = 0; i < dateOffsetOptions.length; i++) {
                    const opt = dateOffsetOptions[i];
                    const curBtn = opt.querySelector(".btn.current");
                    const prevBtn = opt.querySelector(".btn.previous");
                    if (offset === "previous") {
                        if (curBtn) curBtn.classList.remove("disabled");
                    } else if (offset === "current") {
                        if (curBtn) curBtn.classList.add("disabled");
                        if (prevBtn) prevBtn.classList.remove("disabled");
                    }
                }
            }
            this.refreshChartData(appId, offset);
        });
        onAll(".date-navigator .btn-prev", "click", (e) => {
            const chartsBox = e.currentTarget.closest(".charts-box");
            const appId = chartsBox ? chartsBox.dataset.appId : null;
            if (this.currentPeriod === "day") {
                this.currentBaseDate = this.currentBaseDate.subtract(1, "day");
            } else if (this.currentPeriod === "week") {
                this.currentBaseDate = this.currentBaseDate.subtract(1, "week");
            } else if (this.currentPeriod === "month") {
                this.currentBaseDate = this.currentBaseDate.subtract(1, "month");
            } else if (this.currentPeriod === "year") {
                this.currentBaseDate = this.currentBaseDate.subtract(1, "year");
            }
            this.updateDateNavigator();
            this.refreshChartData(appId);
        });
        onAll(".date-navigator .btn-next", "click", (e) => {
            const btn = e.currentTarget;
            if (btn.classList.contains("disabled")) return;
            const chartsBox = btn.closest(".charts-box");
            const appId = chartsBox ? chartsBox.dataset.appId : null;
            if (this.currentPeriod === "day") {
                this.currentBaseDate = this.currentBaseDate.add(1, "day");
            } else if (this.currentPeriod === "week") {
                this.currentBaseDate = this.currentBaseDate.add(1, "week");
            } else if (this.currentPeriod === "month") {
                this.currentBaseDate = this.currentBaseDate.add(1, "month");
            } else if (this.currentPeriod === "year") {
                this.currentBaseDate = this.currentBaseDate.add(1, "year");
            }
            this.updateDateNavigator();
            this.refreshChartData(appId);
        });
        onAll(".date-navigator .btn-today", "click", (e) => {
            const chartsBox = e.currentTarget.closest(".charts-box");
            const appId = chartsBox ? chartsBox.dataset.appId : null;
            this.currentBaseDate = dayjs();
            this.updateDateNavigator();
            this.refreshChartData(appId);
        });
        onAll(".date-navigator .btn-date", "click", (e) => {
            const picker = e.currentTarget.querySelector(".date-picker-input");
            if (picker) {
                if (typeof picker.showPicker === "function") {
                    try {
                        picker.showPicker();
                    } catch (err) {
                        // ignore if already open or unsupported (e.g. WebKit bug #261703)
                    }
                } else {
                    picker.focus();
                }
            }
        });
        onAll(".date-navigator .date-picker-input", "change", (e) => {
            const input = e.currentTarget;
            const val = input.value;
            const chartsBox = input.closest(".charts-box");
            const appId = chartsBox ? chartsBox.dataset.appId : null;
            if (val) {
                this.currentBaseDate = dayjs(val);
                this.updateDateNavigator();
                this.refreshChartData(appId);
            }
        });
        onAll(".metrics-options .metrics-toggle", "click", () => {
            const groupId = this.currentGroupId;
            const currentExpanded = this.isMetricsExpanded(groupId);
            this.metricsExpandedByGroup[groupId] = !currentExpanded;
            this.updateMetricsVisibility();
        });
        onAll(".metrics-options .metrics-charts-toggle", "click", () => {
            const groupId = this.currentGroupId;
            const bars = this.getGroupMetricsBars(groupId);
            if (!bars.length) return;
            if (this.areAllMetricsChartsExpanded(groupId)) {
                this.metricsViewer.collapseAllBarCharts(bars);
            } else {
                if (!this.isMetricsExpanded(groupId)) {
                    this.metricsExpandedByGroup[groupId] = true;
                    this.updateMetricsVisibility();
                }
                this.metricsViewer.expandAllBarCharts(bars);
            }
            this.updateMetricsChartsToggleState(groupId);
        });
        onAll(".speed-options .btn", "click", (e) => {
            const btn = e.currentTarget;
            const faster = !btn.classList.contains("on");
            const speedBtns = document.querySelectorAll(".speed-options .btn");
            for (let i = 0; i < speedBtns.length; i++) {
                speedBtns[i].classList.toggle("on", faster);
            }
            [...new Set(this.clients)].forEach(client => {
                if (client && typeof client.changePollingInterval === "function") {
                    client.changePollingInterval(faster ? 1 : 0);
                }
            });
        });
        onAll(".open-popup", "click", () => {
            let url = this.baseUrl + "/appmon/dashboard/popup/" + (this.appsToSubscribe || "");
            if (this.nodeToSubscribe) {
                url += "?nodeId=" + encodeURIComponent(this.nodeToSubscribe);
            }
            const name = "appmon_dashboard_popup";
            const features = "width=1500,height=1045,menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes";
            const popup = window.open(url, name, features);
            if (popup) {
                this.suspendMonitoring();
                this.showPopupModeMessage();
                popup.focus();
            }
        });

        // Delegated clicks on document
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                const maximizedSqlBoxes = document.querySelectorAll(".sql-traces-box.maximized");
                for (let i = 0; i < maximizedSqlBoxes.length; i++) {
                    this.setSqlTracesMaximized(maximizedSqlBoxes[i], false);
                }
            }
        }, { signal });

        document.addEventListener("click", (e) => {
            const target = e.target;
            if (!target || typeof target.closest !== "function") return;

            const closePopoverBtn = target.closest("#metric-popover .btn-close-popover");
            if (closePopoverBtn) {
                e.stopPropagation();
                this.metricsViewer.hideMetricPopover();
                return;
            }

            const toggleChartsBtn = target.closest(".node.metrics-bar .btn-toggle-charts");
            if (toggleChartsBtn) {
                e.stopPropagation();
                const barEl = toggleChartsBtn.closest(".node.metrics-bar");
                if (barEl) {
                    this.metricsViewer.toggleBarCharts(barEl);
                    this.updateMetricsChartsToggleState();
                }
                return;
            }

            const metricItem = target.closest(".metrics-bar .metric.available");
            if (metricItem) {
                e.stopPropagation();
                const nodeIndex = metricItem.dataset.nodeIndex;
                const exporterKey = metricItem.dataset.exporterKey;
                const node = (nodeIndex !== undefined) ? this.nodes[Number(nodeIndex)] : null;
                const nodeId = node ? node.id : null;
                this.metricsViewer.toggleMetricPopover(exporterKey, metricItem, nodeId);
                return;
            }

            if (!target.closest("#metric-popover, .metrics-bar .metric.available")) {
                this.metricsViewer.hideMetricPopover();
            }

            const statCard = target.closest(".session-box .stat-card.stat-users, .session-box .stat-card:has(.numberOfUsers)");
            if (statCard) {
                e.preventDefault();
                e.stopPropagation();
                const sessionBox = statCard.closest(".session-box");
                if (sessionBox) {
                    const groupId = sessionBox.dataset.groupId;
                    const nodeIndex = sessionBox.dataset.nodeIndex;
                    let viewer = null;
                    if (groupId && this.groupViewers[groupId]) {
                        viewer = this.groupViewers[groupId];
                    } else if (nodeIndex !== undefined && this.viewers[Number(nodeIndex)]) {
                        viewer = this.viewers[Number(nodeIndex)];
                    }
                    if (viewer && typeof viewer.toggleSessionTableView === "function") {
                        viewer.toggleSessionTableView(sessionBox);
                    }
                }
                return;
            }

            const uptimeEl = target.closest(".session-box .status-panel .uptime");
            if (uptimeEl) {
                e.preventDefault();
                this.uptimeMode = (this.uptimeMode === "uptime" ? "since" : "uptime");
                this.renderUptime();
                return;
            }

            const filterBtn = target.closest(".session-box .session-node-filter .btn");
            if (filterBtn) {
                const filter = filterBtn.closest(".session-node-filter");
                const sessionBox = filterBtn.closest(".session-box");
                if (filter && sessionBox) {
                    const groupId = sessionBox.dataset.groupId;
                    const appId = sessionBox.dataset.appId;
                    const eventId = sessionBox.dataset.eventId;
                    const nodeId = filterBtn.getAttribute("data-node-id") || "";

                    const btns = filter.querySelectorAll(".btn");
                    for (let i = 0; i < btns.length; i++) {
                        btns[i].classList.remove("on");
                    }
                    filterBtn.classList.add("on");

                    if (groupId && this.groupViewers[groupId]) {
                        this.groupViewers[groupId].setSessionFilter(appId, eventId, nodeId);
                    }
                }
                return;
            }

            const sessionLi = target.closest(".session-box ul.sessions li");
            if (sessionLi) {
                sessionLi.classList.toggle("designated");
                return;
            }

            const sqlCaptureAllBtn = target.closest(".sql-traces-box .btn-sql-capture-all");
            if (sqlCaptureAllBtn) {
                e.stopPropagation();
                if (this.isDemo) return;
                const sqlTracesBox = sqlCaptureAllBtn.closest(".sql-traces-box");
                const appId = sqlTracesBox ? sqlTracesBox.dataset.appId : null;
                if (appId) {
                    this.sendAppToggleCommand(appId, "sqlAll", !this.isAppSqlCaptureAll(appId));
                }
                return;
            }

            const sqlCaptureParamsBtn = target.closest(".sql-traces-box .btn-sql-capture-params");
            if (sqlCaptureParamsBtn) {
                e.stopPropagation();
                if (this.isDemo) return;
                const sqlTracesBox = sqlCaptureParamsBtn.closest(".sql-traces-box");
                const appId = sqlTracesBox ? sqlTracesBox.dataset.appId : null;
                if (appId) {
                    this.sendAppToggleCommand(appId, "sqlParams", !this.isAppSqlCaptureParams(appId));
                }
                return;
            }

            const expandSqlTracesBtn = target.closest(".sql-traces-box .btn-expand-sql-traces");
            if (expandSqlTracesBtn) {
                e.stopPropagation();
                const sqlTracesBox = expandSqlTracesBtn.closest(".sql-traces-box");
                if (sqlTracesBox) {
                    const maximized = !sqlTracesBox.classList.contains("maximized");
                    this.setSqlTracesMaximized(sqlTracesBox, maximized);
                }
                return;
            }

            const sqlTracesToggleBtn = target.closest(".sql-traces-box .btn-toggle-sql-traces, .sql-traces-box .sql-traces-header");
            if (sqlTracesToggleBtn && !target.closest(".btn-sql-capture-all, .btn-sql-capture-params, .btn-clear-sql-traces, .btn-expand-sql-traces")) {
                const sqlTracesBox = sqlTracesToggleBtn.closest(".sql-traces-box");
                if (sqlTracesBox && !sqlTracesBox.classList.contains("maximized")) {
                    const collapsed = sqlTracesBox.classList.toggle("collapsed");
                    const iconBtn = sqlTracesBox.querySelector(".btn-toggle-sql-traces");
                    if (iconBtn) {
                        iconBtn.classList.toggle("bi-chevron-down", collapsed);
                        iconBtn.classList.toggle("bi-chevron-up", !collapsed);
                    }
                }
                return;
            }

            const clearSqlTracesBtn = target.closest(".sql-traces-box .btn-clear-sql-traces");
            if (clearSqlTracesBtn) {
                e.stopPropagation();
                const sqlTracesBox = clearSqlTracesBtn.closest(".sql-traces-box");
                if (sqlTracesBox) {
                    const groupId = sqlTracesBox.dataset.groupId;
                    const nodeIndex = sqlTracesBox.dataset.nodeIndex;
                    const appId = sqlTracesBox.dataset.appId;
                    const eventId = sqlTracesBox.dataset.eventId || "activity";
                    const viewer = (groupId && this.groupViewers[groupId]) ||
                        (nodeIndex !== undefined && this.viewers[Number(nodeIndex)]);
                    if (viewer && typeof viewer.clearSqlTraces === "function") {
                        viewer.clearSqlTraces(appId, eventId);
                    }
                }
                return;
            }

            const copyRunnableBtn = target.closest(".sql-traces-box .btn-copy-runnable-sql");
            if (copyRunnableBtn) {
                e.stopPropagation();
                const runnableSql = copyRunnableBtn.dataset.runnableSql || "";
                if (runnableSql && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                    navigator.clipboard.writeText(runnableSql).then(() => {
                        copyRunnableBtn.classList.remove("bi-clipboard");
                        copyRunnableBtn.classList.add("bi-check2");
                        setTimeout(() => {
                            copyRunnableBtn.classList.remove("bi-check2");
                            copyRunnableBtn.classList.add("bi-clipboard");
                        }, 1200);
                    }).catch(() => {});
                }
                return;
            }

            const copySqlBtn = target.closest(".sql-traces-box .btn-copy-sql");
            if (copySqlBtn) {
                e.stopPropagation();
                const wrap = copySqlBtn.closest(".sql-text-wrap");
                const codeEl = wrap ? wrap.querySelector(".sql-text") : null;
                if (codeEl && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
                    navigator.clipboard.writeText(codeEl.textContent || "").then(() => {
                        copySqlBtn.classList.remove("bi-clipboard");
                        copySqlBtn.classList.add("bi-check2");
                        setTimeout(() => {
                            copySqlBtn.classList.remove("bi-check2");
                            copySqlBtn.classList.add("bi-clipboard");
                        }, 1200);
                    }).catch(() => {});
                }
                return;
            }

            const sqlTextEl = target.closest(".sql-traces-box .sql-text");
            if (sqlTextEl) {
                e.stopPropagation();
                sqlTextEl.classList.toggle("wrapped");
                return;
            }

            const sqlTraceSummary = target.closest(".sql-traces-box .sql-trace-summary");
            if (sqlTraceSummary) {
                const itemEl = sqlTraceSummary.closest(".sql-trace-item");
                const sqlTracesBox = sqlTraceSummary.closest(".sql-traces-box");
                if (itemEl && sqlTracesBox) {
                    const traceId = itemEl.getAttribute("data-trace-id");
                    const groupId = sqlTracesBox.dataset.groupId;
                    const nodeIndex = sqlTracesBox.dataset.nodeIndex;
                    const appId = sqlTracesBox.dataset.appId;
                    const eventId = sqlTracesBox.dataset.eventId || "activity";
                    const viewer = (groupId && this.groupViewers[groupId]) ||
                        (nodeIndex !== undefined && this.viewers[Number(nodeIndex)]);
                    if (viewer && traceId && typeof viewer.selectSqlTrace === "function") {
                        viewer.selectSqlTrace(appId, eventId, traceId);
                    }
                }
                return;
            }

            const statusPanel = target.closest(".session-box .status-panel");
            if (statusPanel) {
                if (target.closest(".uptime, .stat-card")) return;
                const knobBar = statusPanel.querySelector(".knob-bar");
                const isMobile = knobBar ? (knobBar.getClientRects().length > 0) : false;
                if (!isMobile) return;

                if (!statusPanel.classList.contains("expanded")) {
                    statusPanel.classList.add("expanded");
                } else if (target.closest(".knob-bar")) {
                    statusPanel.classList.remove("expanded");
                }
            }
        }, { signal });

        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                const tableBoxes = document.querySelectorAll(".session-box.is-table-view");
                for (let i = 0; i < tableBoxes.length; i++) {
                    const box = tableBoxes[i];
                    const groupId = box.dataset.groupId;
                    const nodeIndex = box.dataset.nodeIndex;
                    const viewer = (groupId && this.groupViewers[groupId]) ||
                        (nodeIndex !== undefined && this.viewers[Number(nodeIndex)]);
                    if (viewer && typeof viewer.closeSessionTableView === "function") {
                        viewer.closeSessionTableView(box);
                    }
                }
                this.metricsViewer.hideMetricPopover();
            }
        }, { signal });

        onAll(".console-box .tailing-switch", "click", (e) => {
            const btn = e.currentTarget;
            const consoleBox = btn.closest(".console-box");
            if (!consoleBox) return;
            const consoleEl = consoleBox.querySelector(".console");
            if (!consoleEl) return;

            const nodeIndex = consoleBox.dataset.nodeIndex;
            const groupId = consoleBox.dataset.groupId;
            const isTailing = (consoleEl.dataset.tailing === "true");
            const newTailingState = !isTailing;

            consoleEl.dataset.tailing = newTailingState ? "true" : "false";
            const statusEl = consoleBox.querySelector(".tailing-status");
            if (statusEl) statusEl.classList.toggle("on", newTailingState);
            btn.setAttribute("title", newTailingState ? (btn.dataset.titleOn || "") : (btn.dataset.titleOff || ""));

            if (newTailingState) {
                if (groupId && this.groupViewers[groupId]) {
                    this.groupViewers[groupId].refreshConsole(consoleEl);
                } else if (nodeIndex !== undefined && this.viewers[Number(nodeIndex)]) {
                    this.viewers[Number(nodeIndex)].refreshConsole(consoleEl);
                }
            }
        });

        onAll(".console-box .pause-switch", "click", (e) => {
            const btn = e.currentTarget;
            const icon = btn.querySelector(".icon");
            const consoleBox = btn.closest(".console-box");
            if (!consoleBox) return;
            const consoleEl = consoleBox.querySelector(".console");
            if (!consoleEl) return;

            const isPause = (consoleEl.dataset.pause === "true");
            const newPauseState = !isPause;

            consoleEl.dataset.pause = newPauseState ? "true" : "false";
            btn.classList.toggle("on", newPauseState);

            if (newPauseState) {
                btn.setAttribute("title", btn.dataset.titleResume || "");
                if (icon) {
                    if (icon.dataset.iconPause) icon.classList.remove(icon.dataset.iconPause);
                    if (icon.dataset.iconResume) icon.classList.add(icon.dataset.iconResume);
                }
            } else {
                btn.setAttribute("title", btn.dataset.titlePause || "");
                if (icon) {
                    if (icon.dataset.iconResume) icon.classList.remove(icon.dataset.iconResume);
                    if (icon.dataset.iconPause) icon.classList.add(icon.dataset.iconPause);
                }
            }
        });

        onAll(".console-box .wide-switch", "click", () => {
            this.setConsoleWideMode(!this.consoleWideMode);
        });

        onAll(".console-box .expand-switch", "click", (e) => {
            const btn = e.currentTarget;
            const consoleBox = btn.closest(".console-box");
            if (!consoleBox) return;

            const isMaximized = consoleBox.classList.contains("maximized");
            this.setConsoleMaximized(consoleBox, !isMaximized);
        });

        onAll(".console-box .clear-screen", "click", (e) => {
            const consoleBox = e.currentTarget.closest(".console-box");
            if (!consoleBox) return;
            const consoleEl = consoleBox.querySelector(".console");
            const groupId = consoleBox.dataset.groupId;
            const nodeIndex = consoleBox.dataset.nodeIndex;
            if (groupId && this.groupViewers[groupId]) {
                this.groupViewers[groupId].clearConsole(consoleEl);
            } else if (nodeIndex !== undefined && this.viewers[Number(nodeIndex)]) {
                this.viewers[Number(nodeIndex)].clearConsole(consoleEl);
            }
        });

        onAll(".console-box .console", "scroll", (e) => {
            const consoleEl = e.currentTarget;
            const consoleBox = consoleEl.closest(".console-box");
            const loadPrev = consoleBox ? consoleBox.querySelector(".load-previous") : null;
            if (!loadPrev) return;

            const shouldShow = (consoleEl.scrollTop === 0);
            const isShown = (loadPrev.dataset.scrollShown !== "false");
            if (shouldShow === isShown) return;

            loadPrev.dataset.scrollShown = shouldShow ? "true" : "false";
            if (shouldShow) {
                loadPrev.style.display = "";
                if (typeof loadPrev.animate === "function") {
                    loadPrev.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
                }
            } else {
                loadPrev.style.display = "none";
            }
        }, { passive: true });

        onAll(".console-box .load-previous", "click", (e) => {
            const consoleBox = e.currentTarget.closest(".console-box");
            if (!consoleBox) return;
            const consoleEl = consoleBox.querySelector(".console");
            const nodeIndex = consoleBox.dataset.nodeIndex;
            const groupId = consoleBox.dataset.groupId;
            const appId = consoleBox.dataset.appId;
            const logId = consoleBox.dataset.logId;

            if (groupId && this.groupViewers[groupId]) {
                const loadedLines = this.groupViewers[groupId].prepareToLoadPrevious(consoleEl);
                const aliveNodes = this.nodes.filter(n => n.group === groupId && n.alive);
                aliveNodes.forEach(node => {
                    this.clients[node.index].loadPrevious(appId, logId, loadedLines, node.id);
                });
            } else if (nodeIndex !== undefined) {
                const idx = Number(nodeIndex);
                if (this.viewers[idx]) {
                    const loadedLines = this.viewers[idx].prepareToLoadPrevious(consoleEl);
                    this.clients[idx].loadPrevious(appId, logId, loadedLines, this.nodes[idx].id);
                }
            }
        });

        window.addEventListener("resize", () => {
            this.viewers.forEach(v => v.updateCanvasWidth());
            Object.values(this.groupViewers).forEach(v => v.updateCanvasWidth());
        }, { signal });

        document.addEventListener("visibilitychange", () => {
            if (!document.hidden && !this.destroyed) {
                this.viewers.forEach(v => {
                    v.resetCurrentActivityCounts();
                });
                Object.values(this.groupViewers).forEach(v => {
                    v.resetCurrentActivityCounts();
                });
                this.apps.forEach(app => {
                    if (app.active) {
                        this.refreshData(app.id, app.active);
                    }
                });
            }
        }, { signal });
    }

    formatUptime(startTime) {
        if (!startTime) return "";
        const now = Date.now();
        const start = new Date(startTime).getTime();
        let diffSec = Math.max(0, Math.floor((now - start) / 1000));

        const days = Math.floor(diffSec / 86400);
        diffSec %= 86400;
        const hours = Math.floor(diffSec / 3600);
        diffSec %= 3600;
        const minutes = Math.floor(diffSec / 60);
        const seconds = diffSec % 60;

        const parts = [];
        if (days > 0) {
            parts.push(`${days} ${days === 1 ? "day" : "days"}`);
            if (hours > 0) {
                parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
            }
        } else if (hours > 0) {
            parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
            if (minutes > 0) {
                parts.push(`${minutes} ${minutes === 1 ? "min" : "mins"}`);
            }
        } else if (minutes > 0) {
            parts.push(`${minutes} ${minutes === 1 ? "min" : "mins"}`);
            if (seconds > 0) {
                parts.push(`${seconds} ${seconds === 1 ? "sec" : "secs"}`);
            }
        } else {
            parts.push(`${seconds} ${seconds === 1 ? "sec" : "secs"}`);
        }
        return `up ${parts.join(", ")}`;
    }

    renderUptime(uptimeEl, startTime) {
        const unwrapped = uptimeEl && uptimeEl.nodeType ? uptimeEl : (uptimeEl && uptimeEl[0] ? uptimeEl[0] : null);
        const targets = unwrapped ? [unwrapped] : document.querySelectorAll(".session-box .status-panel .uptime");
        const mode = this.uptimeMode || "uptime";

        for (let i = 0; i < targets.length; i++) {
            const el = targets[i];
            const time = startTime || el.getAttribute("data-start-time");
            if (!time) continue;

            const uptimeStr = this.formatUptime(time);
            const sinceStr = "Since " + dayjs.utc(time).local().format("LLL");
            const textEl = el.querySelector(".uptime-text");

            if (mode === "uptime") {
                if (textEl) textEl.textContent = uptimeStr;
                el.setAttribute("title", `${sinceStr} (Click to toggle)`);
            } else {
                if (textEl) textEl.textContent = sinceStr;
                el.setAttribute("title", `${uptimeStr} (Click to toggle)`);
            }
        }

        if (!this.uptimeTimer && typeof window !== "undefined") {
            this.uptimeTimer = setInterval(() => {
                if (typeof document !== "undefined" && document.hidden) return;
                this.renderUptime();
            }, 30000);
        }
    }

    updateDateNavigator() {
        let label = "";
        let isTodayOrFuture = false;
        const now = dayjs();

        if (this.currentPeriod === "day") {
            label = this.currentBaseDate.format("YYYY-MM-DD");
            isTodayOrFuture = !this.currentBaseDate.isBefore(now, "day");
        } else if (this.currentPeriod === "week") {
            const dayOfWeek = this.currentBaseDate.day();
            const diff = (dayOfWeek === 0 ? -6 : 1 - dayOfWeek);
            const monday = this.currentBaseDate.add(diff, "day");
            const sunday = monday.add(6, "day");
            label = monday.format("M/D") + " ~ " + sunday.format("M/D");
            isTodayOrFuture = !sunday.isBefore(now, "day");
        } else if (this.currentPeriod === "month") {
            label = this.currentBaseDate.format("YYYY-MM");
            isTodayOrFuture = !this.currentBaseDate.isBefore(now, "month");
        } else if (this.currentPeriod === "year") {
            label = this.currentBaseDate.format("YYYY");
            isTodayOrFuture = !this.currentBaseDate.isBefore(now, "year");
        }

        const dateStr = this.currentBaseDate.format("YYYY-MM-DD");
        const boxes = document.querySelectorAll(".charts-box.available");
        for (let i = 0; i < boxes.length; i++) {
            const box = boxes[i];
            const dateLabel = box.querySelector(".date-navigator .date-label");
            if (dateLabel) dateLabel.textContent = label;
            const datePicker = box.querySelector(".date-navigator .date-picker-input");
            if (datePicker) datePicker.value = dateStr;
            const nextBtn = box.querySelector(".date-navigator .btn-next");
            if (nextBtn) nextBtn.classList.toggle("disabled", isTodayOrFuture);
        }
    }

    getDateUnit() {
        if (this.currentPeriod && this.currentPeriod !== "live") {
            return this.currentPeriod;
        }
        return this.dateUnit || null;
    }

    resetDateOffsetOptions(appId) {
        const selector = appId
            ? `.charts-box[data-app-id="${this.esc(appId)}"] .date-offset-options`
            : ".charts-box.available .date-offset-options";
        const options = document.querySelectorAll(selector);
        for (let i = 0; i < options.length; i++) {
            const cur = options[i].querySelector(".btn.current");
            const prev = options[i].querySelector(".btn.previous");
            if (cur) cur.classList.add("disabled");
            if (prev) prev.classList.remove("disabled");
        }
        this.updateDateNavigator();
    }

    refreshChartData(appId, dateOffset) {
        if (!appId) {
            const activeApp = this.apps.find(a => a.active);
            if (!activeApp) return;
            appId = activeApp.id;
        }

        if (this.refreshChartTimer) {
            clearTimeout(this.refreshChartTimer);
            this.refreshChartTimer = null;
        }

        const groupId = this.currentGroupId;
        const nodesInGroup = this.nodes.filter(n => n.group === groupId);
        const isSingleNodeGroup = (nodesInGroup.length <= 1);
        const selectedNodeId = isSingleNodeGroup ? (nodesInGroup[0] ? nodesInGroup[0].id : null) : this.selectedNodeIdByGroup[groupId];
        const isGroupView = !isSingleNodeGroup && !selectedNodeId;

        const options = ["appId:" + appId, "type:data/chart"];
        if (this.currentPeriod && this.currentPeriod !== "live") {
            options.push("period:" + this.currentPeriod);
            options.push("baseDate:" + this.currentBaseDate.format("YYYY-MM-DD"));
        } else if (dateOffset === "previous") {
            let maxStartDate = "";
            if (isGroupView && this.groupViewers[groupId]) {
                maxStartDate = this.groupViewers[groupId].getMaxStartDatetime(appId);
            } else if (!isGroupView) {
                const node = this.nodes.find(n => n.id === selectedNodeId);
                if (node && this.viewers[node.index]) {
                    maxStartDate = this.viewers[node.index].getMaxStartDatetime(appId);
                }
            }
            if (maxStartDate) {
                options.push("dateOffset:" + maxStartDate);
            } else {
                const prevBtns = document.querySelectorAll(`.charts-box[data-app-id="${this.esc(appId)}"] .date-offset-options .btn.previous`);
                for (let i = 0; i < prevBtns.length; i++) {
                    prevBtns[i].classList.add("disabled");
                }
                return;
            }
        }

        this.refreshChartTimer = setTimeout(() => {
            this.refreshChartTimer = null;

            if (isGroupView) {
                const groupViewer = this.groupViewers[groupId];
                const aliveNodesInGroup = this.nodes.filter(n => n.group === groupId && n.alive && n.subscribed);
                if (aliveNodesInGroup.length > 0) {
                    if (groupViewer) groupViewer.setLoading(appId, true);
                    const repNode = aliveNodesInGroup.find(n => n.primary) || aliveNodesInGroup[0];
                    const chartOptions = [...options];
                    const repClient = this.clients[repNode.index];
                    if (repClient) {
                        repClient.refresh(chartOptions, repNode.id, "group");
                    } else if (groupViewer) {
                        groupViewer.setLoading(appId, false);
                    }
                } else if (groupViewer) {
                    groupViewer.setLoading(appId, false);
                }
            } else {
                const selectedNode = this.nodes.find(n => n.id === selectedNodeId);
                if (selectedNode && this.viewers[selectedNode.index]) {
                    const client = this.clients[selectedNode.index];
                    if (client && selectedNode.alive && selectedNode.subscribed) {
                        this.viewers[selectedNode.index].setLoading(appId, true);
                        const nodeOptions = [...options];
                        client.refresh(nodeOptions, selectedNode.id);
                    } else {
                        this.viewers[selectedNode.index].setLoading(appId, false);
                    }
                }
            }
        }, 100);
    }

    refreshData(appId, withLogs, dateOffset) {
        if (!appId) {
            const activeApp = this.apps.find(a => a.active);
            if (!activeApp) return;
            appId = activeApp.id;
        }

        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }

        if (withLogs) {
            this.pendingRefreshWithLogs = true;
        }

        const groupId = this.currentGroupId;
        const nodesInGroup = this.nodes.filter(n => n.group === groupId);
        const isSingleNodeGroup = (nodesInGroup.length <= 1);
        const selectedNodeId = isSingleNodeGroup ? (nodesInGroup[0] ? nodesInGroup[0].id : null) : this.selectedNodeIdByGroup[groupId];
        const isGroupView = !isSingleNodeGroup && !selectedNodeId;

        const options = ["appId:" + appId];
        if (this.currentPeriod && this.currentPeriod !== "live") {
            options.push("period:" + this.currentPeriod);
            options.push("baseDate:" + this.currentBaseDate.format("YYYY-MM-DD"));
        } else if (dateOffset === "previous") {
            let maxStartDate = "";
            if (isGroupView && this.groupViewers[groupId]) {
                maxStartDate = this.groupViewers[groupId].getMaxStartDatetime(appId);
            } else if (!isGroupView) {
                const node = this.nodes.find(n => n.id === selectedNodeId);
                if (node && this.viewers[node.index]) {
                    maxStartDate = this.viewers[node.index].getMaxStartDatetime(appId);
                }
            }
            if (maxStartDate) {
                options.push("dateOffset:" + maxStartDate);
            } else {
                const prevBtns = document.querySelectorAll(`.charts-box[data-app-id="${this.esc(appId)}"] .date-offset-options .btn.previous`);
                for (let i = 0; i < prevBtns.length; i++) {
                    prevBtns[i].classList.add("disabled");
                }
                return;
            }
        }

        this.refreshTimer = setTimeout(() => {
            this.refreshTimer = null;
            if (this.destroyed) {
                return;
            }
            const refreshWithLogs = this.pendingRefreshWithLogs;
            this.pendingRefreshWithLogs = false;

            if (isGroupView) {
                const groupViewer = this.groupViewers[groupId];
                if (refreshWithLogs && groupViewer) {
                    groupViewer.clearAllConsoles();
                }

                const aliveNodesInGroup = this.nodes.filter(n => n.group === groupId && n.alive && n.subscribed);
                if (aliveNodesInGroup.length > 0) {
                    if (groupViewer) groupViewer.setLoading(appId, true);
                    const repNode = aliveNodesInGroup.find(n => n.primary) || aliveNodesInGroup[0];
                    const chartOptions = [...options];
                    const repClient = this.clients[repNode.index];
                    if (repClient) {
                        repClient.refresh(chartOptions, repNode.id, "group");
                    } else if (groupViewer) {
                        groupViewer.setLoading(appId, false);
                    }
                    aliveNodesInGroup.forEach(node => {
                        if (node.id !== repNode.id) {
                            const nodeOptions = [...options];
                            const client = this.clients[node.index];
                            if (client) {
                                client.refresh(nodeOptions, node.id, "none");
                            }
                        }
                    });
                } else if (groupViewer) {
                    groupViewer.setLoading(appId, false);
                }
            } else {
                const selectedNode = this.nodes.find(n => n.id === selectedNodeId);
                if (selectedNode && this.viewers[selectedNode.index]) {
                    if (refreshWithLogs) this.clearConsole(selectedNode.index);
                    const client = this.clients[selectedNode.index];
                    if (client && selectedNode.alive && selectedNode.subscribed) {
                        this.viewers[selectedNode.index].setLoading(appId, true);
                        const nodeOptions = [...options];
                        if (refreshWithLogs) nodeOptions.push("withLogs:true");
                        client.refresh(nodeOptions, selectedNode.id);
                    } else {
                        this.viewers[selectedNode.index].setLoading(appId, false);
                    }
                }
            }
        }, 100);
    }

    suspendMonitoring() {
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = null;
        }
        if (this.refreshChartTimer) {
            clearTimeout(this.refreshChartTimer);
            this.refreshChartTimer = null;
        }
        if (this.nodeJoinedTimer) {
            clearTimeout(this.nodeJoinedTimer);
            this.nodeJoinedTimer = null;
        }
        [...new Set(this.clients)].forEach(client => {
            if (client) client.destroy();
        });
        this.clients = [];
        this.viewers.forEach(viewer => {
            if (viewer) viewer.setEnable(false);
        });
        Object.values(this.groupViewers).forEach(viewer => {
            if (viewer) viewer.setEnable(false);
        });
    }

    showLoadingMessage() {
        this.clearView();
        this.showEl(document.getElementById("appmon-loading-message"));
    }

    showEmptyAppMessage() {
        this.clearView();
        const emptyBox = document.getElementById("appmon-empty-message");
        if (emptyBox) {
            const retryBtn = emptyBox.querySelector(".retry-btn");
            if (retryBtn) {
                retryBtn.onclick = () => {
                    emptyBox.style.display = "none";
                    this.rebuild();
                };
            }
            emptyBox.style.display = "";
        }
    }

    showPopupModeMessage() {
        this.clearView();
        const messageBox = document.getElementById("appmon-popup-message");
        if (messageBox) {
            const resumeBtn = messageBox.querySelector(".resume-here");
            if (resumeBtn) {
                resumeBtn.onclick = () => {
                    location.reload();
                };
            }
            messageBox.style.display = "";
        }
    }

    clearView() {
        this.hideEl(document.getElementById("appmon-loading-message"));
        this.hideEl(document.getElementById("appmon-empty-message"));
        this.hideEl(document.getElementById("appmon-popup-message"));
        const maximizedSqlBoxes = document.querySelectorAll(".sql-traces-box.maximized");
        for (let i = 0; i < maximizedSqlBoxes.length; i++) {
            this.setSqlTracesMaximized(maximizedSqlBoxes[i], false);
        }
        const maximizedConsoleBoxes = document.querySelectorAll(".console-box.maximized");
        for (let i = 0; i < maximizedConsoleBoxes.length; i++) {
            this.setConsoleMaximized(maximizedConsoleBoxes[i], false);
        }
        this.hideAll(".group-bar, .node-bar, .node.metrics-bar, .app-bar, .app.tabs, .app-bar .app-controls, .dashboard-grid");
        this.removeAll(
            ".group.tabs .tabs-title.available, .node.tabs .tabs-title.available, .app.tabs .tabs-title.available, " +
            ".node.metrics-bar.available, .node.metrics-bar .metric.available, " +
            ".event-box.available, .charts-box.available, .chart-box.available, .sql-traces-box.available, .console-box.available"
        );
        this.hideAll(
            ".group.tabs .tabs-title:not(.available), .node.tabs .tabs-title:not(.available), .app.tabs .tabs-title:not(.available), " +
            ".node.metrics-bar:not(.available), .event-box:not(.available), .charts-box:not(.available), .sql-traces-box:not(.available), .console-box:not(.available)"
        );
    }

    clearConsole(nodeIndex) {
        const consoleEls = document.querySelectorAll(`.console-box[data-node-index="${nodeIndex}"] .console`);
        for (let i = 0; i < consoleEls.length; i++) {
            const el = consoleEls[i];
            if (this.viewers[nodeIndex]) {
                this.viewers[nodeIndex].clearConsole(el);
            } else {
                el.textContent = "";
            }
        }
    }

    clearSessions(nodeIndex) {
        const sessionsEls = document.querySelectorAll(`.session-box[data-node-index="${nodeIndex}"] .sessions`);
        for (let i = 0; i < sessionsEls.length; i++) {
            sessionsEls[i].textContent = "";
        }
    }

    applyWideSwitchState(consoleBoxes, isWide) {
        for (let i = 0; i < consoleBoxes.length; i++) {
            const box = consoleBoxes[i];
            box.classList.toggle("col-lg-6", !isWide);
            box.classList.toggle("col-lg-12", isWide);
            const switches = box.querySelectorAll(".wide-switch");
            for (let j = 0; j < switches.length; j++) {
                const sw = switches[j];
                sw.classList.toggle("on", isWide);
                sw.setAttribute("title", isWide ? (sw.dataset.titleNormal || "Half width") : (sw.dataset.titleWide || "Full width"));
                const icons = sw.querySelectorAll(".icon");
                for (let k = 0; k < icons.length; k++) {
                    const ic = icons[k];
                    if (isWide) {
                        if (ic.dataset.iconWide) ic.classList.remove(ic.dataset.iconWide);
                        if (ic.dataset.iconNormal) ic.classList.add(ic.dataset.iconNormal);
                    } else {
                        if (ic.dataset.iconNormal) ic.classList.remove(ic.dataset.iconNormal);
                        if (ic.dataset.iconWide) ic.classList.add(ic.dataset.iconWide);
                    }
                }
            }
        }
    }

    setConsoleWideMode(isWide) {
        this.consoleWideMode = isWide;
        this.apps.forEach(app => {
            if (app.logs && app.logs.length > 1) {
                const boxes = document.querySelectorAll(`.console-box.available[data-app-id="${this.esc(app.id)}"]`);
                this.applyWideSwitchState(boxes, isWide);
            }
        });
    }

    buildView() {
        this.showAll(".node-bar, .app-bar, .app.tabs, .dashboard-grid");
        if (this.groups.length > 0) {
            this.showAll(".group-bar");
            this.groups.forEach(group => {
                const groupTab = this.addGroupTab(group);
                const groupIndicator = groupTab ? groupTab.querySelector(".indicator") : null;
                const groupViewer = this.groupViewers[group.id];
                if (groupViewer) {
                    groupViewer.putIndicator("group", "event", "", groupIndicator);
                }
                this.nodes.forEach(node => {
                    if (node.group === group.id) {
                        this.viewers[node.index].putIndicator("group", "event", "", groupIndicator);
                    }
                });
            });
        } else {
            this.hideAll(".group-bar");
        }

        this.nodes.forEach(node => {
            const nodeTab = this.addNodeTab(node);
            const nodeIndicator = nodeTab ? nodeTab.querySelector(".indicator") : null;
            this.changeNodeState(node);
            this.viewers[node.index].putIndicator("node", "event", node.id, nodeIndicator);
            if (node.group && this.groupViewers[node.group]) {
                this.groupViewers[node.group].putIndicator("node", "event", node.id, nodeIndicator);
            }
            this.addNodeMetricsBar(node);
        });

        this.apps.forEach(app => {
            const appTab = this.addAppTab(app);
            const appIndicator = appTab ? appTab.querySelector(".indicator") : null;

            // Setup Group-level DOM and Viewers for multi-node groups
            this.groups.forEach(group => {
                const nodesInGroup = this.nodes.filter(n => n.group === group.id);
                if (nodesInGroup.length > 1 && (!app.group || app.group === group.id)) {
                    const groupViewer = this.groupViewers[group.id];
                    if (groupViewer) {
                        groupViewer.putIndicator("app", "event", app.id, appIndicator);
                        if (app.events && app.events.length) {
                            const groupEventBox = this.addGroupEventBox(group, app);
                            app.events.forEach(event => {
                                if (event.id === "activity") {
                                    const trackBox = this.addGroupTrackBox(groupEventBox, group, app, event);
                                    groupViewer.putDisplay(app.id, event.id, trackBox);
                                    groupViewer.putIndicator(app.id, "event", event.id, trackBox.querySelector(".activity-status"));
                                } else if (event.id === "session") {
                                    groupViewer.putDisplay(app.id, event.id, this.addGroupSessionBox(groupEventBox, group, app, event));
                                }
                            });
                            const groupChartsBox = this.addGroupChartsBox(group, app);
                            const defaultBtn = groupChartsBox.querySelector(".control-bar .date-unit-options .btn.default");
                            if (defaultBtn) defaultBtn.textContent = this.counterPersistInterval + "m";
                            app.events.forEach(event => {
                                if (event.id === "activity" || event.id === "session") {
                                    const chartBox = this.addGroupChartBox(groupChartsBox, group, app, event);
                                    groupViewer.putChart(app.id, event.id, chartBox.querySelector(".chart"));
                                }
                            });
                            app.events.forEach(event => {
                                if (event.id === "activity" && event.profiling && event.profiling.sql) {
                                    const sqlBox = this.addGroupSqlTracesBox(group, app, event);
                                    if (sqlBox) {
                                        sqlBox.dataset.sqlDisabled = (!this.isAppSqlEnabled(app.id) ? "true" : "false");
                                    }
                                    groupViewer.putSqlTraceDisplay(app.id, event.id, sqlBox);
                                }
                            });
                        }
                        if (app.logs) {
                            app.logs.forEach(logInfo => {
                                const groupConsoleBox = this.addGroupConsoleBox(group, app, logInfo);
                                if (groupConsoleBox) {
                                    groupConsoleBox.dataset.logDisabled = (!this.isLogItemEnabled(app.id, logInfo) ? "true" : "false");
                                }
                                const consoleEl = groupConsoleBox.querySelector(".console");
                                if (consoleEl) consoleEl.dataset.tailing = "true";
                                const tailingStatus = groupConsoleBox.querySelector(".tailing-status");
                                if (tailingStatus) tailingStatus.classList.add("on");
                                groupViewer.putConsole(app.id, logInfo.id, consoleEl);
                                groupViewer.putIndicator(app.id, "log", logInfo.id, groupConsoleBox.querySelector(".status-bar"));
                            });
                        }
                    }
                }
            });

            // Setup Node-level DOM and Viewers
            this.nodes.forEach(node => {
                if (!app.group || app.group === node.group) {
                    const viewer = this.viewers[node.index];
                    viewer.putIndicator("app", "event", app.id, appIndicator);
                    if (app.metrics && app.metrics.length) {
                        app.metrics.forEach(metric => {
                            const metricEl = metric.heading ?
                                this.addNodeMetric(node, metric) :
                                this.addAppMetric(node, app, metric);
                            if (metricEl) {
                                metricEl.dataset.exporterKey = app.id + ":metric:" + metric.id;
                                this.metricsViewer.putMetric(node.id, app.id, metric.id, metricEl);
                            }
                        });
                    }
                    if (app.events && app.events.length) {
                        const eventBox = this.addEventBox(node, app);
                        app.events.forEach(event => {
                            if (event.id === "activity") {
                                const trackBox = this.addTrackBox(eventBox, node, app, event);
                                viewer.putDisplay(app.id, event.id, trackBox);
                                viewer.putIndicator(app.id, "event", event.id, trackBox.querySelector(".activity-status"));
                            } else if (event.id === "session") {
                                viewer.putDisplay(app.id, event.id, this.addSessionBox(eventBox, node, app, event));
                            }
                        });
                        const chartsBox = this.addChartsBox(node, app);
                        const defaultBtn = chartsBox.querySelector(".control-bar .date-unit-options .btn.default");
                        if (defaultBtn) defaultBtn.textContent = this.counterPersistInterval + "m";
                        app.events.forEach(event => {
                            if (event.id === "activity" || event.id === "session") {
                                const chartBox = this.addChartBox(chartsBox, node, app, event);
                                viewer.putChart(app.id, event.id, chartBox.querySelector(".chart"));
                            }
                        });
                        app.events.forEach(event => {
                            if (event.id === "activity" && event.profiling && event.profiling.sql) {
                                const sqlBox = this.addSqlTracesBox(node, app, event);
                                if (sqlBox) {
                                    sqlBox.dataset.sqlDisabled = (!this.isAppSqlEnabled(app.id) ? "true" : "false");
                                }
                                viewer.putSqlTraceDisplay(app.id, event.id, sqlBox);
                            }
                        });
                    }
                    if (app.logs) {
                        app.logs.forEach(logInfo => {
                            const consoleBox = this.addConsoleBox(node, app, logInfo);
                            if (consoleBox) {
                                consoleBox.dataset.logDisabled = (!this.isLogItemEnabled(app.id, logInfo) ? "true" : "false");
                            }
                            const consoleEl = consoleBox.querySelector(".console");
                            if (consoleEl) consoleEl.dataset.tailing = "true";
                            const tailingStatus = consoleBox.querySelector(".tailing-status");
                            if (tailingStatus) tailingStatus.classList.add("on");
                            viewer.putConsole(app.id, logInfo.id, consoleEl);
                            viewer.putIndicator(app.id, "log", logInfo.id, consoleBox.querySelector(".status-bar"));
                        });
                    }
                }
            });
        });
        this.changeApp();
    }

    addGroupTab(groupInfo) {
        const tabs = document.querySelector(".group.tabs");
        const tab = this.cloneTemplate(".tabs-title", tabs);
        if (!tab) return null;
        tab.classList.add("available");
        this.setAttrs(tab, { "data-group-id": groupInfo.id, "title": groupInfo.description });
        const titleEl = tab.querySelector("a .title");
        if (titleEl) titleEl.textContent = " " + (groupInfo.title || groupInfo.id) + " ";
        tabs.appendChild(tab);
        this.showEl(tab);
        return tab;
    }

    addNodeTab(nodeInfo) {
        const tabs = document.querySelector(".node.tabs");
        const tab = this.cloneTemplate(".tabs-title", tabs);
        if (!tab) return null;
        tab.classList.add("available");
        this.setAttrs(tab, {
            "data-node-index": nodeInfo.index,
            "data-node-id": nodeInfo.id,
            "data-group-id": nodeInfo.group
        });
        const titleEl = tab.querySelector("a .title");
        if (titleEl) titleEl.textContent = " " + (nodeInfo.title || nodeInfo.id) + " ";
        const nodesInGroup = this.nodes.filter(n => n.group === nodeInfo.group);
        const numEl = tab.querySelector(".number");
        if (numEl) {
            numEl.textContent = (nodesInGroup.length > 1) ? (" " + nodeInfo.nodeNoInGroup) : "";
        }
        tabs.appendChild(tab);
        this.showEl(tab);
        return tab;
    }

    addAppTab(appInfo) {
        const tabs = document.querySelector(".app.tabs");
        const tab = this.cloneTemplate(".tabs-title", tabs);
        if (!tab) return null;
        tab.classList.add("available");
        this.setAttrs(tab, {
            "data-app-id": appInfo.id,
            "data-group-id": appInfo.group,
            "title": appInfo.title
        });
        const titleEl = tab.querySelector("a .title");
        if (titleEl) titleEl.textContent = " " + appInfo.title + " ";
        tabs.appendChild(tab);
        this.showEl(tab);
        return tab;
    }

    addNodeMetricsBar(nodeInfo) {
        const bars = document.querySelectorAll(".node.metrics-bar");
        if (!bars.length) return null;
        bars[0].style.display = "none";
        const newBar = bars[0].cloneNode(true);
        newBar.style.display = "none";
        newBar.classList.add("available");
        newBar.classList.remove("charts-expanded");
        newBar.setAttribute("data-node-index", String(nodeInfo.index));
        const numEl = newBar.querySelector(".number");
        if (numEl) numEl.textContent = " " + nodeInfo.nodeNoInGroup;

        let actionsEl = newBar.querySelector(".metrics-bar-actions");
        if (!actionsEl) {
            actionsEl = document.createElement("div");
            actionsEl.className = "metrics-bar-actions";
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "btn btn-toggle-charts";
            btn.title = "Expand metric charts";
            btn.setAttribute("aria-expanded", "false");
            const icon = document.createElement("i");
            icon.className = "bi bi-graph-up";
            btn.appendChild(icon);
            actionsEl.appendChild(btn);
            newBar.appendChild(actionsEl);
        } else {
            const btn = actionsEl.querySelector(".btn-toggle-charts");
            if (btn) {
                btn.classList.remove("on");
                btn.setAttribute("aria-expanded", "false");
                btn.setAttribute("title", "Expand metric charts");
            }
        }

        const panel = newBar.querySelector(".metrics-charts-panel");
        if (panel) {
            panel.style.display = "none";
            panel.textContent = "";
        }

        return this.insertAfter(newBar, bars[bars.length - 1]);
    }

    addNodeMetric(nodeInfo, metricInfo) {
        const bar = document.querySelector(`.node.metrics-bar[data-node-index="${nodeInfo.index}"]`);
        if (!bar) return null;
        this.showEl(bar);
        bar.setAttribute("data-has-metrics", "true");
        const container = bar.querySelector(".node-metrics");
        if (!container) return null;
        this.showEl(container);
        const metricEl = this.cloneTemplate(".metric", container);
        if (!metricEl) return null;
        metricEl.classList.add("available");
        this.setAttrs(metricEl, {
            "data-node-index": nodeInfo.index,
            "data-metric-id": metricInfo.id
        });
        const nameEl = metricEl.querySelector("dt .name");
        if (nameEl) {
            nameEl.textContent = metricInfo.title || "";
            if (metricInfo.description !== undefined && metricInfo.description !== null) {
                nameEl.setAttribute("title", metricInfo.description);
            }
        }
        if (metricInfo.unit) {
            const unitEl = metricEl.querySelector(".unit");
            if (unitEl) unitEl.textContent = metricInfo.unit;
        }
        container.appendChild(metricEl);
        this.showEl(metricEl);
        return metricEl;
    }

    addAppMetric(nodeInfo, appInfo, metricInfo) {
        const bar = document.querySelector(`.node.metrics-bar[data-node-index="${nodeInfo.index}"]`);
        if (!bar) return null;
        this.showEl(bar);
        bar.setAttribute("data-has-metrics", "true");
        const container = bar.querySelector(".app-metrics");
        if (!container) return null;
        this.showEl(container);
        const metricEl = this.cloneTemplate(".metric", container);
        if (!metricEl) return null;
        metricEl.classList.add("available");
        this.setAttrs(metricEl, {
            "data-node-index": nodeInfo.index,
            "data-app-id": appInfo.id,
            "data-metric-id": metricInfo.id
        });
        const nameEl = metricEl.querySelector("dt .name");
        if (nameEl) {
            nameEl.textContent = metricInfo.title || "";
            if (metricInfo.description !== undefined && metricInfo.description !== null) {
                nameEl.setAttribute("title", metricInfo.description);
            }
        }
        if (metricInfo.unit) {
            const unitEl = metricEl.querySelector(".unit");
            if (unitEl) unitEl.textContent = metricInfo.unit;
        }
        container.appendChild(metricEl);
        this.showEl(metricEl);
        return metricEl;
    }

    addGroupEventBox(groupInfo, appInfo) {
        const box = this.cloneTemplate(".event-box");
        if (!box) return null;
        box.classList.add("available", "group-view");
        this.setAttrs(box, { "data-group-id": groupInfo.id, "data-app-id": appInfo.id });
        return this.insertBefore(box, document.querySelector(".console-box"));
    }

    addGroupTrackBox(eventBox, groupInfo, appInfo, eventInfo) {
        const tracks = eventBox.querySelectorAll(".track-box");
        if (!tracks.length) return null;
        tracks[0].style.display = "none";
        const newTrack = tracks[0].cloneNode(true);
        newTrack.classList.add("available");
        this.setAttrs(newTrack, {
            "data-group-id": groupInfo.id,
            "data-app-id": appInfo.id,
            "data-event-id": eventInfo.id
        });
        this.insertAfter(newTrack, tracks[tracks.length - 1]);
        this.showEl(newTrack);
        return newTrack;
    }

    addGroupSessionBox(eventBox, groupInfo, appInfo, eventInfo) {
        const sessions = eventBox.querySelectorAll(".session-box");
        if (!sessions.length) return null;
        sessions[0].style.display = "none";
        const newSession = sessions[0].cloneNode(true);
        newSession.classList.add("available");
        this.setAttrs(newSession, {
            "data-group-id": groupInfo.id,
            "data-app-id": appInfo.id,
            "data-event-id": eventInfo.id
        });

        const nodesInGroup = this.nodes.filter(n => n.group === groupInfo.id);
        if (nodesInGroup.length > 1) {
            const filter = newSession.querySelector(".session-node-filter");
            if (filter) {
                this.showEl(filter);
                filter.textContent = "";
                const allBtn = document.createElement("button");
                allBtn.type = "button";
                allBtn.className = "btn btn-node on";
                allBtn.setAttribute("data-node-id", "");
                allBtn.textContent = "All";
                filter.appendChild(allBtn);

                nodesInGroup.forEach(node => {
                    const label = node.nodeNoInGroup || node.id;
                    const btn = document.createElement("button");
                    btn.type = "button";
                    btn.className = "btn btn-node";
                    btn.setAttribute("data-node-id", node.id);
                    btn.setAttribute("title", node.id);
                    btn.style.display = "none";
                    btn.textContent = String(label);
                    filter.appendChild(btn);
                });
            }
        }

        this.insertAfter(newSession, sessions[sessions.length - 1]);
        this.showEl(newSession);
        return newSession;
    }

    addGroupSqlTracesBox(groupInfo, appInfo, eventInfo) {
        const box = this.cloneTemplate(".sql-traces-box");
        if (!box) return null;
        box.classList.add("available", "group-view");
        this.setAttrs(box, {
            "data-group-id": groupInfo.id,
            "data-app-id": appInfo.id,
            "data-event-id": eventInfo.id
        });
        return this.insertBefore(box, document.querySelector(".console-box"));
    }

    addGroupChartsBox(groupInfo, appInfo) {
        const box = this.cloneTemplate(".charts-box");
        if (!box) return null;
        box.classList.add("available", "group-view");
        this.setAttrs(box, { "data-group-id": groupInfo.id, "data-app-id": appInfo.id });
        return this.insertBefore(box, document.querySelector(".console-box"));
    }

    addGroupChartBox(chartsBox, groupInfo, appInfo, eventInfo) {
        const chart = this.cloneTemplate(".chart-box", chartsBox);
        if (!chart) return null;
        chart.classList.add("available");
        this.setAttrs(chart, {
            "data-group-id": groupInfo.id,
            "data-app-id": appInfo.id,
            "data-event-id": eventInfo.id
        });
        chartsBox.appendChild(chart);
        this.showEl(chart);
        return chart;
    }

    addGroupConsoleBox(groupInfo, appInfo, logInfo) {
        const isSingle = (appInfo.logs && appInfo.logs.length === 1);
        const isWide = isSingle || this.consoleWideMode;
        const colClass = isWide ? "col-lg-12" : "col-lg-6";
        const consoles = document.querySelectorAll(".console-box");
        if (!consoles.length) return null;
        consoles[0].style.display = "none";
        const newBox = consoles[0].cloneNode(true);
        newBox.style.display = "none";
        newBox.classList.add("available", "group-view", colClass);
        this.setAttrs(newBox, {
            "data-group-id": groupInfo.id,
            "data-app-id": appInfo.id,
            "data-log-id": logInfo.id
        });
        const h4 = newBox.querySelector(".status-bar h4");
        if (h4) h4.textContent = logInfo.file;
        if (isSingle) {
            const ws = newBox.querySelector(".wide-switch");
            if (ws) ws.remove();
        } else if (this.consoleWideMode) {
            this.applyWideSwitchState([newBox], true);
        }
        return this.insertAfter(newBox, consoles[consoles.length - 1]);
    }

    addEventBox(nodeInfo, appInfo) {
        const box = this.cloneTemplate(".event-box");
        if (!box) return null;
        box.classList.add("available");
        this.setAttrs(box, { "data-node-index": nodeInfo.index, "data-app-id": appInfo.id });
        return this.insertBefore(box, document.querySelector(".console-box"));
    }

    addTrackBox(eventBox, nodeInfo, appInfo, eventInfo) {
        const tracks = eventBox.querySelectorAll(".track-box");
        if (!tracks.length) return null;
        tracks[0].style.display = "none";
        const newTrack = tracks[0].cloneNode(true);
        newTrack.classList.add("available");
        this.setAttrs(newTrack, {
            "data-node-index": nodeInfo.index,
            "data-app-id": appInfo.id,
            "data-event-id": eventInfo.id
        });
        this.insertAfter(newTrack, tracks[tracks.length - 1]);
        this.showEl(newTrack);
        return newTrack;
    }

    addSessionBox(eventBox, nodeInfo, appInfo, eventInfo) {
        const sessions = eventBox.querySelectorAll(".session-box");
        if (!sessions.length) return null;
        sessions[0].style.display = "none";
        const newSession = sessions[0].cloneNode(true);
        newSession.classList.add("available");
        this.setAttrs(newSession, {
            "data-node-index": nodeInfo.index,
            "data-app-id": appInfo.id,
            "data-event-id": eventInfo.id
        });
        this.insertAfter(newSession, sessions[sessions.length - 1]);
        this.showEl(newSession);
        return newSession;
    }

    addSqlTracesBox(nodeInfo, appInfo, eventInfo) {
        const box = this.cloneTemplate(".sql-traces-box");
        if (!box) return null;
        box.classList.add("available");
        this.setAttrs(box, {
            "data-node-index": nodeInfo.index,
            "data-app-id": appInfo.id,
            "data-event-id": eventInfo.id
        });
        return this.insertBefore(box, document.querySelector(".console-box"));
    }

    addChartsBox(nodeInfo, appInfo) {
        const box = this.cloneTemplate(".charts-box");
        if (!box) return null;
        box.classList.add("available");
        this.setAttrs(box, { "data-node-index": nodeInfo.index, "data-app-id": appInfo.id });
        return this.insertBefore(box, document.querySelector(".console-box"));
    }

    addChartBox(chartsBox, nodeInfo, appInfo, eventInfo) {
        const chart = this.cloneTemplate(".chart-box", chartsBox);
        if (!chart) return null;
        chart.classList.add("available");
        this.setAttrs(chart, {
            "data-node-index": nodeInfo.index,
            "data-app-id": appInfo.id,
            "data-event-id": eventInfo.id
        });
        chartsBox.appendChild(chart);
        this.showEl(chart);
        return chart;
    }

    addConsoleBox(nodeInfo, appInfo, logInfo) {
        const isSingle = (appInfo.logs && appInfo.logs.length === 1);
        const isWide = isSingle || this.consoleWideMode;
        const colClass = isWide ? "col-lg-12" : "col-lg-6";
        const consoles = document.querySelectorAll(".console-box");
        if (!consoles.length) return null;
        consoles[0].style.display = "none";
        const newBox = consoles[0].cloneNode(true);
        newBox.style.display = "none";
        newBox.classList.add("available", colClass);
        this.setAttrs(newBox, {
            "data-node-index": nodeInfo.index,
            "data-app-id": appInfo.id,
            "data-log-id": logInfo.id
        });
        const h4 = newBox.querySelector(".status-bar h4");
        if (h4) h4.textContent = logInfo.file;
        if (isSingle) {
            const ws = newBox.querySelector(".wide-switch");
            if (ws) ws.remove();
        } else if (this.consoleWideMode) {
            this.applyWideSwitchState([newBox], true);
        }
        return this.insertAfter(newBox, consoles[consoles.length - 1]);
    }

    destroy() {
        this.destroyed = true;
        if (this.eventsAbortController) {
            this.eventsAbortController.abort();
            this.eventsAbortController = null;
        }
        if (this.currentFetchController) {
            this.currentFetchController.abort();
            this.currentFetchController = null;
        }
        if (this.reconnectConfigSyncController) {
            this.reconnectConfigSyncController.abort();
            this.reconnectConfigSyncController = null;
        }
        if (this.uptimeTimer) {
            clearInterval(this.uptimeTimer);
            this.uptimeTimer = null;
        }
        if (this.sqlCaptureTimer) {
            clearInterval(this.sqlCaptureTimer);
            this.sqlCaptureTimer = null;
        }
        this.suspendMonitoring();
        this.viewers.forEach((viewer) => {
            if (viewer && typeof viewer.destroy === "function") {
                viewer.destroy();
            }
        });
        this.viewers = [];
        Object.values(this.groupViewers).forEach((viewer) => {
            if (viewer && typeof viewer.destroy === "function") {
                viewer.destroy();
            }
        });
        this.groupViewers = {};
        this.nodes = [];
        this.apps = [];
        this.groups = [];
        if (Array.isArray(this.observers)) {
            this.observers.forEach((observer) => observer.disconnect());
            this.observers = [];
        }
        if (this.metricsViewer && typeof this.metricsViewer.clear === "function") {
            this.metricsViewer.clear();
        }
        this.clearView();
    }

    isAppSqlEnabled(appId) {
        const st = this.appStates[appId];
        if (st && st.sqlEnabled !== undefined) {
            return !!st.sqlEnabled;
        }
        const app = this.apps.find(a => a.id === appId);
        if (app && Array.isArray(app.events)) {
            return app.events.some(ev => ev.profiling && ev.profiling.sql && ev.profiling.sql.enabled);
        }
        return false;
    }

    isAppLogEnabled(appId) {
        const st = this.appStates[appId];
        if (st && st.logEnabled !== undefined) {
            return !!st.logEnabled;
        }
        const app = this.apps.find(a => a.id === appId);
        if (app && Array.isArray(app.logs)) {
            return app.logs.some(logInfo => logInfo.enabled !== false);
        }
        return false;
    }

    isLogItemEnabled(appId, logInfo) {
        const st = this.appStates[appId];
        if (st && st.logOverridden) {
            return !!st.logEnabled;
        }
        if (st && st.logEnabled === false) {
            return false;
        }
        return !logInfo || logInfo.enabled !== false;
    }

    updateAppControls(appId) {
        const controlsEl = document.querySelector(".app-bar .app-controls");
        if (controlsEl) {
            if (this.isDemo || !appId) {
                controlsEl.style.display = "none";
            } else {
                const app = this.apps.find(a => a.id === appId);
                const st = this.appStates[appId] || {};
                const sqlBtn = controlsEl.querySelector(".sql-toggle");
                const logBtn = controlsEl.querySelector(".log-toggle");

                const hasSql = (st.sqlEnabled !== undefined) ||
                    !!(app && Array.isArray(app.events) && app.events.some(ev => ev.profiling && ev.profiling.sql));
                if (sqlBtn) {
                    if (hasSql) {
                        const sqlOn = this.isAppSqlEnabled(appId);
                        sqlBtn.style.display = "";
                        sqlBtn.classList.toggle("on", sqlOn);
                        sqlBtn.setAttribute("title", sqlOn ? "Disable SQL profiling" : "Enable SQL profiling");
                        sqlBtn.setAttribute("aria-pressed", sqlOn ? "true" : "false");
                    } else {
                        sqlBtn.style.display = "none";
                    }
                }

                const hasLog = (st.logEnabled !== undefined) ||
                    !!(app && Array.isArray(app.logs) && app.logs.length > 0);
                if (logBtn) {
                    if (hasLog) {
                        const logOn = this.isAppLogEnabled(appId);
                        logBtn.style.display = "";
                        logBtn.classList.toggle("on", logOn);
                        logBtn.setAttribute("title", logOn ? "Disable log output" : "Enable log output");
                        logBtn.setAttribute("aria-pressed", logOn ? "true" : "false");
                    } else {
                        logBtn.style.display = "none";
                    }
                }

                controlsEl.style.display = (hasSql || hasLog) ? "flex" : "none";
            }
        }
        if (appId) {
            this.updateSqlCaptureControls(appId);
        }
    }

    isAppSqlCaptureAll(appId) {
        const st = this.appStates[appId];
        if (!st || !st.sqlCaptureAll) return false;
        if (st.sqlCaptureAllExpiresAt && Date.now() >= st.sqlCaptureAllExpiresAt) {
            st.sqlCaptureAll = false;
            st.sqlCaptureAllExpiresAt = 0;
            return false;
        }
        return true;
    }

    isAppSqlCaptureParams(appId) {
        const st = this.appStates[appId];
        if (!st || !st.sqlCaptureParams) return false;
        if (st.sqlCaptureParamsExpiresAt && Date.now() >= st.sqlCaptureParamsExpiresAt) {
            st.sqlCaptureParams = false;
            st.sqlCaptureParamsExpiresAt = 0;
            return false;
        }
        return true;
    }

    formatRemainingCountdown(expiresAt) {
        if (!expiresAt || expiresAt <= Date.now()) return "";
        const secs = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
        const m = Math.floor(secs / 60);
        const s = secs % 60;
        return m + ":" + String(s).padStart(2, "0");
    }

    updateSqlCaptureControls(appId) {
        if (!appId) return;
        const escApp = this.esc(appId);
        const boxes = document.querySelectorAll(`.sql-traces-box.available[data-app-id="${escApp}"]`);
        const st = this.appStates[appId] || {};
        const allOn = !this.isDemo && this.isAppSqlCaptureAll(appId);
        const paramsOn = !this.isDemo && this.isAppSqlCaptureParams(appId);
        const allCountdown = allOn ? this.formatRemainingCountdown(st.sqlCaptureAllExpiresAt) : "";
        const paramsCountdown = paramsOn ? this.formatRemainingCountdown(st.sqlCaptureParamsExpiresAt) : "";

        for (let i = 0; i < boxes.length; i++) {
            const box = boxes[i];
            const allBtn = box.querySelector(".btn-sql-capture-all");
            if (allBtn) {
                if (this.isDemo) {
                    allBtn.style.display = "none";
                } else {
                    allBtn.style.display = "";
                    allBtn.classList.toggle("on", allOn);
                    allBtn.setAttribute("aria-pressed", allOn ? "true" : "false");
                    const labelEl = allBtn.querySelector(".btn-label");
                    if (labelEl) {
                        labelEl.textContent = allCountdown ? ("All SQL " + allCountdown) : "All SQL";
                    }
                }
            }
            const paramsBtn = box.querySelector(".btn-sql-capture-params");
            if (paramsBtn) {
                if (this.isDemo) {
                    paramsBtn.style.display = "none";
                } else {
                    paramsBtn.style.display = "";
                    paramsBtn.classList.toggle("on", paramsOn);
                    paramsBtn.setAttribute("aria-pressed", paramsOn ? "true" : "false");
                    const labelEl = paramsBtn.querySelector(".btn-label");
                    if (labelEl) {
                        labelEl.textContent = paramsCountdown ? ("Params " + paramsCountdown) : "Params";
                    }
                }
            }
        }
        this.syncSqlCaptureTimer();
    }

    syncSqlCaptureTimer() {
        let hasActiveExpiry = false;
        if (!this.isDemo && this.appStates) {
            const now = Date.now();
            for (const appId of Object.keys(this.appStates)) {
                const st = this.appStates[appId];
                if ((st.sqlCaptureAll && st.sqlCaptureAllExpiresAt > now) ||
                        (st.sqlCaptureParams && st.sqlCaptureParamsExpiresAt > now)) {
                    hasActiveExpiry = true;
                    break;
                }
            }
        }
        if (hasActiveExpiry && !this.sqlCaptureTimer) {
            this.sqlCaptureTimer = setInterval(() => {
                if (this.destroyed) return;
                const activeApp = this.apps.find(a => a.active);
                if (activeApp) {
                    this.updateSqlCaptureControls(activeApp.id);
                } else {
                    this.syncSqlCaptureTimer();
                }
            }, 1000);
        } else if (!hasActiveExpiry && this.sqlCaptureTimer) {
            clearInterval(this.sqlCaptureTimer);
            this.sqlCaptureTimer = null;
        }
    }

    sendAppToggleCommand(appId, feature, enabled) {
        const uniqueClients = [...new Set(this.clients)].filter(Boolean);
        let sent = false;
        for (let i = 0; i < uniqueClients.length; i++) {
            const client = uniqueClients[i];
            if (feature === "sql" && typeof client.setSqlEnabled === "function") {
                client.setSqlEnabled(appId, enabled);
                sent = true;
            } else if (feature === "sqlAll" && typeof client.setSqlCaptureAll === "function") {
                client.setSqlCaptureAll(appId, enabled);
                sent = true;
            } else if (feature === "sqlParams" && typeof client.setSqlCaptureParams === "function") {
                client.setSqlCaptureParams(appId, enabled);
                sent = true;
            } else if (feature === "log" && typeof client.setLogEnabled === "function") {
                client.setLogEnabled(appId, enabled);
                sent = true;
            }
            if (sent && this.isGatewayMode) {
                break;
            }
        }
        if (sent) {
            this.handleAppStateChanged(appId, feature, enabled);
        }
    }

    syncSqlBoxes(appId, enabled) {
        const escApp = this.esc(appId);
        const boxes = document.querySelectorAll(`.sql-traces-box.available[data-app-id="${escApp}"]`);
        for (let i = 0; i < boxes.length; i++) {
            const box = boxes[i];
            box.dataset.sqlDisabled = (!enabled ? "true" : "false");
            if (!enabled) {
                const groupId = box.dataset.groupId;
                const nodeIndex = box.dataset.nodeIndex;
                const eventId = box.dataset.eventId || "activity";
                const viewer = (groupId && this.groupViewers[groupId]) ||
                    (nodeIndex !== undefined && this.viewers[Number(nodeIndex)]);
                if (viewer && typeof viewer.clearSqlTraces === "function") {
                    viewer.clearSqlTraces(appId, eventId);
                }
                if (box.classList.contains("maximized")) {
                    this.setSqlTracesMaximized(box, false);
                }
            }
        }
    }

    syncConsoleBoxes(appId, resolveEnabled) {
        const escApp = this.esc(appId);
        const boxes = document.querySelectorAll(`.console-box.available[data-app-id="${escApp}"]`);
        for (let i = 0; i < boxes.length; i++) {
            const box = boxes[i];
            const itemEnabled = resolveEnabled(box);
            box.dataset.logDisabled = (!itemEnabled ? "true" : "false");
            if (!itemEnabled) {
                const consoleEl = box.querySelector(".console");
                const groupId = box.dataset.groupId;
                const nodeIndex = box.dataset.nodeIndex;
                const viewer = (groupId && this.groupViewers[groupId]) ||
                    (nodeIndex !== undefined && this.viewers[Number(nodeIndex)]);
                if (consoleEl) {
                    if (viewer && typeof viewer.clearConsole === "function") {
                        viewer.clearConsole(consoleEl);
                    } else {
                        consoleEl.textContent = "";
                    }
                }
            }
        }
    }

    syncAppStates(newAppStates) {
        if (!newAppStates || typeof newAppStates !== "object" || this.destroyed) {
            return;
        }
        const activeApp = this.apps.find(a => a.active);
        const activeAppId = activeApp ? activeApp.id : null;

        this.apps.forEach(app => {
            const appId = app.id;
            const prevSqlEnabled = this.isAppSqlEnabled(appId);
            const prevLogEnabled = this.isAppLogEnabled(appId);

            const nextRaw = newAppStates[appId];
            if (nextRaw && typeof nextRaw === "object") {
                this.appStates[appId] = JSON.parse(JSON.stringify(nextRaw));
            } else {
                delete this.appStates[appId];
            }

            const nextSqlEnabled = this.isAppSqlEnabled(appId);
            const nextLogEnabled = this.isAppLogEnabled(appId);
            const st = this.appStates[appId];
            const forceAllLogsOn = !!(st && st.logEnabled === true && !st.logOverridden &&
                Array.isArray(app.logs) && app.logs.length > 0 &&
                app.logs.every(l => l.enabled === false));

            this.syncSqlBoxes(appId, nextSqlEnabled);
            this.syncConsoleBoxes(appId, (box) => {
                if (forceAllLogsOn) return true;
                const logId = box.dataset.logId;
                const logInfo = (app.logs && logId) ? app.logs.find(l => l.id === logId) : null;
                return this.isLogItemEnabled(appId, logInfo);
            });

            if (appId === activeAppId) {
                if (prevSqlEnabled !== nextSqlEnabled || prevLogEnabled !== nextLogEnabled) {
                    this.updateVisibility(appId);
                    if (nextLogEnabled && !prevLogEnabled) {
                        setTimeout(() => {
                            if (!this.destroyed) {
                                this.refreshData(appId, true);
                            }
                        }, 50);
                    }
                } else {
                    this.updateAppControls(appId);
                }
            }
        });
        this.syncSqlCaptureTimer();
    }

    hasStructuralConfigChange(data) {
        if (this.isDemo !== Boolean(data.demo)) {
            return true;
        }
        const rawNodes = Array.isArray(data.nodes)
            ? data.nodes.filter(n => !this.nodeToSubscribe || n.id === this.nodeToSubscribe)
            : [];
        if (rawNodes.length !== this.nodes.length) {
            return true;
        }
        for (let i = 0; i < rawNodes.length; i++) {
            if (!this.nodes.some(n => n.id === rawNodes[i].id)) {
                return true;
            }
        }
        const rawApps = Array.isArray(data.apps) ? data.apps : [];
        if (rawApps.length !== this.apps.length) {
            return true;
        }
        const hasSqlProfiling = (app) => !!(app && Array.isArray(app.events) &&
            app.events.some(ev => ev.id === "activity" && ev.profiling && ev.profiling.sql));
        const getLogIdsKey = (app) => (app && Array.isArray(app.logs))
            ? app.logs.map(l => l.id).join(",")
            : "";
        for (let i = 0; i < rawApps.length; i++) {
            const freshApp = rawApps[i];
            const existing = this.apps.find(a => a.id === freshApp.id);
            if (!existing) {
                return true;
            }
            if (hasSqlProfiling(existing) !== hasSqlProfiling(freshApp)) {
                return true;
            }
            if (getLogIdsKey(existing) !== getLogIdsKey(freshApp)) {
                return true;
            }
        }
        return false;
    }

    syncConfigOnReconnect() {
        if (this.destroyed || !this.baseUrl) {
            return;
        }
        if (this.reconnectConfigSyncController) {
            this.reconnectConfigSyncController.abort();
        }
        const abortController = new AbortController();
        this.reconnectConfigSyncController = abortController;
        const startSeq = this.appStateMutationSeq;

        const params = new URLSearchParams();
        if (this.nodeToSubscribe) {
            params.append("nodeToSubscribe", this.nodeToSubscribe);
        }
        if (this.appsToSubscribe) {
            params.append("appsToSubscribe", this.appsToSubscribe);
        }
        const qs = params.toString();
        const url = this.baseUrl + "/appmon/config/data" + (qs ? "?" + qs : "");

        fetch(url, {
            method: "GET",
            headers: { "Accept": "application/json" },
            signal: abortController.signal
        })
            .then(async (response) => {
                if (response.status === 403) {
                    alert("Authentication has expired. You will be redirected to the main page.");
                    window.location.href = this.baseUrl;
                    return null;
                }
                if (!response.ok) {
                    throw new Error("HTTP " + response.status);
                }
                const text = await response.text();
                return text ? JSON.parse(text) : null;
            })
            .then((data) => {
                if (this.reconnectConfigSyncController === abortController) {
                    this.reconnectConfigSyncController = null;
                }
                if (this.destroyed || !data) {
                    return;
                }
                if (this.hasStructuralConfigChange(data)) {
                    this.rebuild();
                    return;
                }
                if (data.token) {
                    this.nodes.forEach(node => {
                        if (node.endpoint) {
                            node.endpoint.token = data.token;
                        }
                    });
                }
                if (Array.isArray(data.apps)) {
                    data.apps.forEach(freshApp => {
                        const existing = this.apps.find(a => a.id === freshApp.id);
                        if (existing) {
                            existing.events = freshApp.events;
                            existing.logs = freshApp.logs;
                        }
                    });
                }
                if (this.appStateMutationSeq === startSeq) {
                    this.syncAppStates(data.appStates || {});
                }
            })
            .catch((error) => {
                if (this.reconnectConfigSyncController === abortController) {
                    this.reconnectConfigSyncController = null;
                }
                if (error && error.name === "AbortError") {
                    return;
                }
                console.warn("Failed to sync AppMon config data after reconnect:", error);
            });
    }

    handleAppStateChanged(appId, feature, enabled, expiresAt) {
        if (!appId) return;
        this.appStateMutationSeq++;
        if (!this.appStates[appId]) {
            this.appStates[appId] = {};
        }
        const activeApp = this.apps.find(a => a.active);
        const isActiveApp = !!(activeApp && activeApp.id === appId);

        if (feature === "sql") {
            const prev = this.appStates[appId].sqlEnabled;
            this.appStates[appId].sqlEnabled = !!enabled;
            if (!enabled) {
                this.appStates[appId].sqlCaptureAll = false;
                this.appStates[appId].sqlCaptureAllExpiresAt = 0;
                this.appStates[appId].sqlCaptureParams = false;
                this.appStates[appId].sqlCaptureParamsExpiresAt = 0;
            }
            this.syncSqlBoxes(appId, !!enabled);
            if (isActiveApp && prev !== !!enabled) {
                this.updateVisibility(appId);
            } else if (isActiveApp) {
                this.updateAppControls(appId);
            }
        } else if (feature === "sqlAll") {
            if (this.isDemo) return;
            this.appStates[appId].sqlCaptureAll = !!enabled;
            this.appStates[appId].sqlCaptureAllExpiresAt = (enabled && expiresAt > 0 ? expiresAt : (enabled ? (this.appStates[appId].sqlCaptureAllExpiresAt || 0) : 0));
            this.updateSqlCaptureControls(appId);
        } else if (feature === "sqlParams") {
            if (this.isDemo) return;
            this.appStates[appId].sqlCaptureParams = !!enabled;
            this.appStates[appId].sqlCaptureParamsExpiresAt = (enabled && expiresAt > 0 ? expiresAt : (enabled ? (this.appStates[appId].sqlCaptureParamsExpiresAt || 0) : 0));
            this.updateSqlCaptureControls(appId);
        } else if (feature === "log") {
            const prev = this.appStates[appId].logEnabled;
            this.appStates[appId].logEnabled = !!enabled;
            this.appStates[appId].logOverridden = true;
            this.syncConsoleBoxes(appId, () => !!enabled);
            if (isActiveApp) {
                this.updateVisibility(appId);
                if (enabled && prev === false) {
                    setTimeout(() => {
                        if (!this.destroyed) {
                            this.refreshData(appId, true);
                        }
                    }, 50);
                }
            }
        }
    }

    syncPageScrollLock() {
        if (typeof document === "undefined") return;
        const hasMaximized = !!document.querySelector(".dashboard-grid .maximized");
        const overflowValue = hasMaximized ? "hidden" : "";
        if (document.documentElement && document.documentElement.style) {
            document.documentElement.style.overflow = overflowValue;
        }
        if (document.body && document.body.style) {
            document.body.style.overflow = overflowValue;
        }
    }

    setConsoleMaximized(consoleBox, maximized) {
        if (!consoleBox) return;
        const isMaximized = !!maximized;
        consoleBox.classList.toggle("maximized", isMaximized);

        const btn = consoleBox.querySelector(".expand-switch");
        if (btn) {
            btn.classList.toggle("on", isMaximized);
            const icon = btn.querySelector(".icon");
            if (isMaximized) {
                btn.setAttribute("title", btn.dataset.titleCompress || "");
                if (icon) {
                    if (icon.dataset.iconExpand) icon.classList.remove(icon.dataset.iconExpand);
                    if (icon.dataset.iconCompress) icon.classList.add(icon.dataset.iconCompress);
                }
            } else {
                btn.setAttribute("title", btn.dataset.titleExpand || "");
                if (icon) {
                    if (icon.dataset.iconCompress) icon.classList.remove(icon.dataset.iconCompress);
                    if (icon.dataset.iconExpand) icon.classList.add(icon.dataset.iconExpand);
                }
            }
        }

        const wideSwitch = consoleBox.querySelector(".wide-switch");
        if (wideSwitch) {
            if (isMaximized) {
                wideSwitch.classList.remove("d-lg-inline-block");
                wideSwitch.style.display = "none";
            } else {
                wideSwitch.classList.add("d-lg-inline-block");
                wideSwitch.style.display = "";
            }
        }
        this.syncPageScrollLock();
    }

    setSqlTracesMaximized(sqlTracesBox, maximized) {
        if (!sqlTracesBox) return;
        sqlTracesBox.classList.toggle("maximized", !!maximized);
        if (maximized && sqlTracesBox.classList.contains("collapsed")) {
            sqlTracesBox.classList.remove("collapsed");
            const toggleBtn = sqlTracesBox.querySelector(".btn-toggle-sql-traces");
            if (toggleBtn) {
                toggleBtn.classList.remove("bi-chevron-down");
                toggleBtn.classList.add("bi-chevron-up");
            }
        }
        const expandBtn = sqlTracesBox.querySelector(".btn-expand-sql-traces");
        if (expandBtn) {
            expandBtn.classList.toggle("on", !!maximized);
            expandBtn.classList.toggle("bi-arrows-fullscreen", !maximized);
            expandBtn.classList.toggle("bi-fullscreen-exit", !!maximized);
            expandBtn.setAttribute("title", maximized
                ? (expandBtn.dataset.titleCompress || "Compress")
                : (expandBtn.dataset.titleExpand || "Expand"));
        }
        const collapseBtn = sqlTracesBox.querySelector(".btn-toggle-sql-traces");
        if (collapseBtn) {
            collapseBtn.style.display = maximized ? "none" : "";
        }
        this.syncPageScrollLock();
    }

    showEl(el, display = "") {
        if (!el) return;
        el.style.display = display;
        if (!display) {
            const computed = el.isConnected ? getComputedStyle(el).display : "";
            if (computed === "none" || (!el.isConnected && (el.classList.contains("session-box") || el.classList.contains("charts-box") || el.classList.contains("sql-traces-box")))) {
                el.style.display = "block";
            }
        }
    }

    hideEl(el) {
        if (el) {
            if (el.classList && el.classList.contains("sql-traces-box") && el.classList.contains("maximized")) {
                this.setSqlTracesMaximized(el, false);
            }
            if (el.classList && el.classList.contains("console-box") && el.classList.contains("maximized")) {
                this.setConsoleMaximized(el, false);
            }
            el.style.display = "none";
        }
    }

    showAll(selector, root = document, display = "") {
        const els = root.querySelectorAll(selector);
        for (let i = 0; i < els.length; i++) {
            this.showEl(els[i], display);
        }
    }

    hideAll(selector, root = document) {
        const els = root.querySelectorAll(selector);
        for (let i = 0; i < els.length; i++) {
            this.hideEl(els[i]);
        }
    }

    removeAll(selector, root = document) {
        const els = root.querySelectorAll(selector);
        for (let i = 0; i < els.length; i++) {
            els[i].remove();
        }
    }

    setAttrs(el, attrs) {
        if (!el || !attrs) return;
        for (const key in attrs) {
            const val = attrs[key];
            if (val !== undefined && val !== null) {
                el.setAttribute(key, String(val));
            }
        }
    }

    cloneTemplate(selector, root = document) {
        const template = root.querySelector(selector);
        if (!template) return null;
        template.style.display = "none";
        const clone = template.cloneNode(true);
        clone.style.display = "none";
        return clone;
    }

    insertAfter(newEl, refEl) {
        if (newEl && refEl && refEl.parentNode) {
            refEl.parentNode.insertBefore(newEl, refEl.nextSibling);
        }
        return newEl;
    }

    insertBefore(newEl, refEl) {
        if (newEl && refEl && refEl.parentNode) {
            refEl.parentNode.insertBefore(newEl, refEl);
        }
        return newEl;
    }

    esc(val) {
        return CSS.escape(String(val));
    }
}
