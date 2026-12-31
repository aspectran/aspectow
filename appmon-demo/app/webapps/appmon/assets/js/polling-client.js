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
 * HTTP Polling implementation of the AppMon client.
 *
 * @version 4.6
 * @last-modified 2026-12-30
 */
class PollingClient extends BaseClient {
    constructor(node, viewer, onSubscribed, onClosed, onFailed, isGatewayMode = false) {
        super(node, viewer, onSubscribed, onClosed, onFailed, isGatewayMode);
        this.pendingCommands = [];
        this.pollingTimer = null;
        this.abortController = null;
        this.stopped = false;
        this.established = false;

        if (!this.isGatewayMode && this.node.port && (location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
            const url = new URL(this.node.endpoint.path, location.href);
            url.port = this.node.port;
            this.node.endpoint.path = url.origin + url.pathname;
        }
    }

    start(appsToSubscribe, nodeToSubscribe) {
        if (this.destroyed) return;
        this.stopped = false;
        this.nodeToSubscribe = nodeToSubscribe;
        this.appsToSubscribe = appsToSubscribe;
        this.subscribe();
    }

    stop() {
        super.stop();
        this.stopped = true;
        this.established = false;
        this.setConnectedNodeId(null);
        if (this.pollingTimer) {
            clearTimeout(this.pollingTimer);
            this.pollingTimer = null;
        }
        if (this.abortController) {
            this.abortController.abort();
            this.abortController = null;
        }
    }

    destroy() {
        this.destroyed = true;
        this.stop();
        super.destroy();
    }

    isConnected() {
        return !this.stopped && this.everConnected && !this.reconnecting;
    }

    onResume() {
        if (this.stopped) {
            return;
        }
        if (this.reconnecting) {
            if (this.lastResumeReconnect && (Date.now() - this.lastResumeReconnect < 500)) {
                return;
            }
            this.lastResumeReconnect = Date.now();
            console.log(this.getConnectedNodeId(), "PollingClient resumed while disconnected, reconnecting immediately");
            this.reconnect(true);
        } else if (this.everConnected) {
            this.immediatePoll();
        }
    }

    async postFormJson(url, params, signal) {
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
                "Accept": "application/json"
            },
            body: params ? params.toString() : undefined,
            credentials: "include",
            cache: "no-store",
            signal
        });
        if (!response.ok) {
            throw new Error("HTTP " + response.status);
        }
        const text = await response.text();
        return text ? JSON.parse(text) : null;
    }

    subscribe(nodeId) {
        if (this.abortController) {
            this.abortController.abort();
        }
        this.abortController = new AbortController();
        const signal = this.abortController.signal;

        const params = new URLSearchParams();
        if (nodeId !== undefined && nodeId !== null) {
            params.append("nodeId", nodeId);
        }
        params.append("timeZone", Intl.DateTimeFormat().resolvedOptions().timeZone);
        if (this.node && this.node.endpoint && this.node.endpoint.token) {
            params.append("token", this.node.endpoint.token);
        }
        if (this.nodeToSubscribe !== undefined && this.nodeToSubscribe !== null) {
            params.append("nodeToSubscribe", this.nodeToSubscribe);
        }
        if (this.appsToSubscribe !== undefined && this.appsToSubscribe !== null) {
            params.append("appsToSubscribe", this.appsToSubscribe);
        }

        this.postFormJson(this.node.endpoint.path + "/appmon/polling/subscribe", params, signal)
            .then((data) => {
                if (this.stopped) return;
                if (data) {
                    if (!data.appsToSubscribe) {
                        console.warn("No verified apps found. Please check the configuration of the backend.");
                        return;
                    }

                    this.everConnected = true;
                    this.reconnecting = false;
                    if (this.retryTimer) {
                        clearTimeout(this.retryTimer);
                        this.retryTimer = null;
                    }
                    this.retryCount = 0;
                    this.node.endpoint["mode"] = "polling";
                    this.node.endpoint["pollingInterval"] = data.pollingInterval;

                    if (data.nodeId) {
                        this.setConnectedNodeId(data.nodeId);
                    }

                    if (data.appStates && this.onAppStatesSynced) {
                        this.onAppStatesSynced(data.appStates);
                    }

                    if (this.isGatewayMode) {
                        for (let id in this.clusterNodes) {
                            this.establish(id, data.nodeAliveMap && data.nodeAliveMap[id]);
                        }
                    } else {
                        this.establish(this.getConnectedNodeId(), true);
                    }

                    if (!this.stopped) {
                        this.appsToSubscribe = data.appsToSubscribe;
                        this.immediatePoll();
                    }
                } else {
                    console.log(this.getConnectedNodeId(), "connection failed");
                    this.printErrorMessage("Connection failed.");
                    this.reconnect();
                }
            })
            .catch((error) => {
                if (this.stopped || (error && error.name === "AbortError")) return;
                console.log(this.getConnectedNodeId(), "connection failed", error);
                this.printErrorMessage("Connection failed.");
                this.reconnect();
            });
    }

    poll() {
        if (this.stopped) return;
        let commands = null;
        if (this.pendingCommands.length) {
            commands = this.pendingCommands.slice();
            this.pendingCommands.length = 0;
        }
        const params = new URLSearchParams();
        if (commands) {
            for (let i = 0; i < commands.length; i++) {
                params.append("commands[]", commands[i]);
            }
        }
        if (this.abortController) {
            this.abortController.abort();
        }
        this.abortController = new AbortController();
        const signal = this.abortController.signal;

        this.postFormJson(this.node.endpoint.path + "/appmon/polling/pull", commands ? params : null, signal)
            .then((data) => {
                if (this.stopped) return;
                if (data && data.messages) {
                    this.processMessages(data.messages);
                    const interval = this.node.endpoint.pollingInterval || 3000;
                    this.pollingTimer = setTimeout(() => {
                        this.poll();
                    }, interval);
                } else {
                    console.log(this.getConnectedNodeId(), "connection lost");
                    this.printErrorMessage("Connection lost.");
                    this.notifyClosed();
                    this.reconnect();
                }
            })
            .catch((error) => {
                if (commands && commands.length) {
                    this.pendingCommands.unshift(...commands);
                }
                if (this.stopped || (error && error.name === "AbortError")) return;
                console.log(this.getConnectedNodeId(), "connection lost", error);
                this.printErrorMessage("Connection lost.");
                this.notifyClosed();
                this.reconnect();
            });
    }

    immediatePoll() {
        if (this.pollingTimer) clearTimeout(this.pollingTimer);
        this.pollingTimer = setTimeout(() => this.poll(), 500);
    }

    changePollingInterval(speed) {
        const params = new URLSearchParams();
        params.append("speed", String(speed));
        this.postFormJson(this.node.endpoint.path + "/appmon/polling/interval", params)
            .then((data) => {
                if (this.stopped) return;
                if (data && data.pollingInterval) {
                    this.node.endpoint.pollingInterval = data.pollingInterval;
                    console.log(this.node.id, "pollingInterval", data.pollingInterval);
                    if (this.pollingTimer) {
                        clearTimeout(this.pollingTimer);
                        this.pollingTimer = setTimeout(() => this.poll(), data.pollingInterval);
                    }
                } else {
                    console.log(this.node.id, "failed to change polling interval");
                }
            })
            .catch((error) => {
                if (this.stopped) return;
                console.log(this.node.id, "failed to change polling interval", error);
            });
    }

    processMessages(messages) {
        if (messages) {
            messages.forEach(msg => {
                const idx = msg.indexOf(':');
                if (idx === -1) return;

                const nodeId = msg.substring(0, idx);
                const message = msg.substring(idx + 1);

                if (message.startsWith(":app:states:")) {
                    try {
                        const states = JSON.parse(message.substring(12));
                        if (this.onAppStatesSynced) {
                            this.onAppStatesSynced(states);
                        }
                    } catch (e) {
                        console.error("Failed to parse app:states message:", message, e);
                    }
                    return;
                }

                if (message.startsWith(":app:")) {
                    const parts = message.split(":");
                    if (parts.length >= 5 && this.onAppStateChanged) {
                        const expiresAt = (parts.length >= 6 && parts[5] ? Number(parts[5]) : 0);
                        this.onAppStateChanged(parts[3], parts[2], parts[4] === "true", expiresAt);
                    }
                    return;
                }

                if (this.isGatewayMode) {
                    if (message.startsWith(":node:joined:")) {
                        try {
                            const nodeInfo = JSON.parse(message.substring(13));
                            if (this.onNodeJoined) this.onNodeJoined(nodeInfo);
                        } catch (e) {
                            console.error("Failed to parse node:joined message:", message, e);
                        }
                        return;
                    }
                    if (message.startsWith(":node:statusChanged:")) {
                        try {
                            const nodeInfo = JSON.parse(message.substring(20));
                            if (this.onNodeStatusChanged) this.onNodeStatusChanged(nodeInfo);
                        } catch (e) {
                            console.error("Failed to parse node:statusChanged message:", message, e);
                        }
                        return;
                    }
                    if (message === ":node:left") {
                        if (this.onNodeLeft) this.onNodeLeft(nodeId);
                        return;
                    }
                }

                // Data messages
                const idx1 = message.indexOf(":");
                const idx2 = (idx1 !== -1 ? message.indexOf(":", idx1 + 1) : -1);
                const type = (idx1 !== -1 && idx2 !== -1) ? message.substring(idx1 + 1, idx2) : "";

                if (type === "metric" || type.startsWith("metric/")) {
                    if (this.metricsViewer) {
                        this.metricsViewer.processMessage(nodeId, message);
                    }
                } else {
                    const viewer = this.getViewer(nodeId);
                    if (viewer) {
                        viewer.processMessage(nodeId, message);
                    } else if (!this.isGatewayMode || this.clusterNodes[nodeId]) {
                        console.warn("No viewer registered for nodeId:", nodeId, "Message:", message);
                    }
                }
            });
        }
    }

    establish(nodeId, alive) {
        const primary = (nodeId === this.getConnectedNodeId());

        const config = this.getNodeConfig(nodeId);
        if (config) {
            config.node.alive = !!alive;
            if (config.onSubscribed && !config.node.subscribed) {
                config.onSubscribed(config.node, primary);
            }
        }

        const viewer = this.getViewer(nodeId);
        if (viewer) {
            if (!alive) {
                viewer.printErrorMessage("Node " + nodeId + " not alive");
            } else {
                viewer.printMessage(nodeId + "Polling every " + this.node.endpoint.pollingInterval + " milliseconds.");
            }
        }
    }

    sendCommand(options, nodeId) {
        if (options) {
            let arr = options.slice();
            arr.push("nodeId:" + (nodeId || this.getConnectedNodeId()));
            const cmd = arr.join(";");
            console.log("send", cmd);
            if (!this.pendingCommands.includes(cmd)) {
                this.pendingCommands.push(cmd);
            }
            if (cmd.startsWith("command:refresh;") ||
                    cmd.startsWith("command:setSqlEnabled;") ||
                    cmd.startsWith("command:setSqlCaptureAll;") ||
                    cmd.startsWith("command:setSqlCaptureParams;") ||
                    cmd.startsWith("command:setLogEnabled;")) {
                this.immediatePoll();
            }
        }
    }
}
