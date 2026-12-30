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
 * The base class for AppMon communication clients.
 * Provides common functionality for connection management and retries.
 *
 * @version 4.5
 * @last-modified 2026-12-29
 */
class BaseClient {
    constructor(node, viewer, onSubscribed, onClosed, onFailed, isGatewayMode) {
        this.node = node;
        this.viewer = viewer;
        this.clusterViewers = {};
        this.clusterNodes = {};
        this.onSubscribed = onSubscribed;
        this.onClosed = onClosed;
        this.onFailed = onFailed;
        this.onNodeJoined = null;
        this.onNodeStatusChanged = null;
        this.onNodeLeft = null;
        this.onAppStateChanged = null;
        this.onAppStatesSynced = null;
        this.onRequireRebuild = null;
        this.isGatewayMode = isGatewayMode;
        this.viewerResolver = null;
        this.metricsViewer = null;
        this.connectedNodeId = null;
        this.nodeToSubscribe = null;
        this.appsToSubscribe = null;
        this.retryCount = 0;
        this.reconnecting = false;
        this.maxRetries = 10;
        this.retryInterval = 5000;
        this.everConnected = false;
        this.retryTimer = null;
        this.lastResumeReconnect = 0;
        this.stopped = false;
        this.destroyed = false;
        this.unloading = false;

        this.handleResume = () => {
            this.unloading = false;
            if (this.destroyed || this.stopped) {
                return;
            }
            if (typeof document !== "undefined" && document.visibilityState === "visible") {
                this.onResume();
            }
        };
        this.handleOnline = () => {
            if (this.destroyed || this.stopped) {
                return;
            }
            this.onResume();
        };
        this.handlePageHide = () => {
            this.unloading = true;
            if (this.retryTimer) {
                clearTimeout(this.retryTimer);
                this.retryTimer = null;
            }
        };

        if (typeof document !== "undefined") {
            document.addEventListener("visibilitychange", this.handleResume);
        }
        if (typeof window !== "undefined") {
            window.addEventListener("beforeunload", this.handlePageHide);
            window.addEventListener("pageshow", this.handleResume);
            window.addEventListener("pagehide", this.handlePageHide);
            window.addEventListener("focus", this.handleResume);
            window.addEventListener("online", this.handleOnline);
        }
    }

    setViewerResolver(resolver) {
        this.viewerResolver = resolver;
    }

    setMetricsViewer(metricsViewer) {
        this.metricsViewer = metricsViewer;
    }

    addClusterViewer(nodeId, viewer) {
        this.clusterViewers[nodeId] = viewer;
    }

    addClusterNode(node, onSubscribed) {
        this.clusterNodes[node.id] = {node, onSubscribed};
    }

    getViewer(nodeId) {
        if (this.viewerResolver) {
            const defaultViewer = (this.isGatewayMode && this.node.id !== nodeId) ? this.clusterViewers[nodeId] : this.viewer;
            const resolved = this.viewerResolver(nodeId, defaultViewer);
            if (resolved !== undefined) return resolved;
        }
        if (this.isGatewayMode && this.node.id !== nodeId) {
            return this.clusterViewers[nodeId];
        }
        return this.viewer;
    }

    getNodeConfig (nodeId) {
        return this.isGatewayMode ? this.clusterNodes[nodeId] : this;
    }

    notifyClosed() {
        if (this.isGatewayMode) {
            for (let id in this.clusterNodes) {
                const config = this.clusterNodes[id];
                if (this.onClosed) this.onClosed(config.node);
            }
        } else {
            if (this.onClosed) this.onClosed(this.node);
        }
    }

    notifyFailed() {
        if (this.isGatewayMode) {
            for (let id in this.clusterNodes) {
                const config = this.clusterNodes[id];
                if (this.onFailed) this.onFailed(config.node);
            }
        } else {
            if (this.onFailed) this.onFailed(this.node);
        }
    }

    printMessage(message) {
        if (this.isGatewayMode) {
            for (let id in this.clusterViewers) {
                const viewer = this.clusterViewers[id];
                if (viewer) {
                    viewer.printMessage(message);
                }
            }
        } else {
            this.viewer.printMessage(message);
        }
    }

    printErrorMessage(message) {
        if (this.isGatewayMode) {
            for (let id in this.clusterViewers) {
                const viewer = this.clusterViewers[id];
                if (viewer) {
                    viewer.printErrorMessage(message);
                }
            }
        } else {
            this.viewer.printErrorMessage(message);
        }
    }

    /**
     * Starts the client connection.
     * @param {string} [appsToSubscribe] - Names of apps to subscribe.
     * @param {string} [nodeToSubscribe] - Node ID to subscribe.
     */
    start(appsToSubscribe, nodeToSubscribe) {
        throw new Error("Method 'start()' must be implemented.");
    }

    /**
     * Stops the client connection.
     */
    stop() {
        this.stopped = true;
        if (this.retryTimer) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
    }

    /**
     * Destroys the client and removes event listeners.
     */
    destroy() {
        this.destroyed = true;
        this.stop();
        if (typeof document !== "undefined") {
            document.removeEventListener("visibilitychange", this.handleResume);
        }
        if (typeof window !== "undefined") {
            window.removeEventListener("beforeunload", this.handlePageHide);
            window.removeEventListener("pageshow", this.handleResume);
            window.removeEventListener("pagehide", this.handlePageHide);
            window.removeEventListener("focus", this.handleResume);
            window.removeEventListener("online", this.handleOnline);
        }
    }

    /**
     * Checks if the client is currently connected.
     * @returns {boolean}
     */
    isConnected() {
        return false;
    }

    getConnectedNodeId() {
        return this.connectedNodeId || (this.node ? this.node.id : null);
    }

    setConnectedNodeId(nodeId) {
        this.connectedNodeId = nodeId;
    }

    /**
     * Called when the page becomes visible or active again (e.g. after returning from mobile background).
     */
    onResume() {
        this.unloading = false;
        if (this.destroyed || this.stopped) {
            return;
        }
        if (!this.isConnected()) {
            if (this.lastResumeReconnect && (Date.now() - this.lastResumeReconnect < 500)) {
                return;
            }
            this.lastResumeReconnect = Date.now();
            console.log(this.getConnectedNodeId(), "app/page resumed, attempting immediate reconnect");
            this.reconnect(true);
        }
    }

    /**
     * Refreshes the monitoring data with the specified options.
     * @param {string[]} [options] - Refresh options.
     * @param {string} [nodeId] - Target node ID.
     * @param {string} [scope] - Scope of refresh (e.g. "group" or "node").
     */
    refresh(options, nodeId, scope) {
        let cmdOptions = ["command:refresh"];
        if (scope) cmdOptions.push("scope:" + scope);
        if (options) cmdOptions.push(...options);
        this.sendCommand(cmdOptions, nodeId);
    }

    focus(appId, nodeId) {
        this.sendCommand([
            "command:focus",
            "appId:" + appId
        ], nodeId);
    }

    loadPrevious(appId, logId, loadedLines, nodeId) {
        this.sendCommand([
            "command:loadPrevious",
            "appId:" + appId,
            "logId:" + logId,
            "loadedLines:" + loadedLines
        ], nodeId);
    }

    setSqlEnabled(appId, enabled, nodeId) {
        this.sendCommand([
            "command:setSqlEnabled",
            "appId:" + appId,
            "enabled:" + (!!enabled)
        ], nodeId);
    }

    setSqlCaptureAll(appId, enabled, nodeId) {
        this.sendCommand([
            "command:setSqlCaptureAll",
            "appId:" + appId,
            "enabled:" + (!!enabled)
        ], nodeId);
    }

    setSqlCaptureParams(appId, enabled, nodeId) {
        this.sendCommand([
            "command:setSqlCaptureParams",
            "appId:" + appId,
            "enabled:" + (!!enabled)
        ], nodeId);
    }

    setLogEnabled(appId, enabled, nodeId) {
        this.sendCommand([
            "command:setLogEnabled",
            "appId:" + appId,
            "enabled:" + (!!enabled)
        ], nodeId);
    }

    /**
     * Sends a command with the specified options.
     * @param {string[]} [options] - Command options.
     * @param {string} [nodeId] - Target node ID.
     */
    sendCommand(options, nodeId) {
        throw new Error("Method 'sendCommand()' must be implemented.");
    }

    /**
     * Handles reconnection logic when a connection is lost or fails.
     * @param {boolean} [immediate=false] - If true, reconnects immediately without backoff delay.
     */
    reconnect(immediate = false) {
        if (this.destroyed || this.stopped || this.unloading) {
            return;
        }
        if (this.retryTimer) {
            clearTimeout(this.retryTimer);
            this.retryTimer = null;
        }
        if (immediate) {
            this.retryCount = 0;
            this.reconnecting = true;
            console.log(this.getConnectedNodeId(), "trying to reconnect immediately");
            this.printMessage("Trying to reconnect immediately...");
            this.start(this.appsToSubscribe, this.nodeToSubscribe);
            return;
        }
        if (this.retryCount++ < this.maxRetries) {
            this.reconnecting = true;
            const nodeIndex = (this.node && typeof this.node.index === 'number') ? this.node.index : 0;
            const jitter = Math.floor(Math.random() * 1000);
            const retryInterval = (this.retryInterval * this.retryCount) + (nodeIndex * 200) + jitter;
            const status = "(" + this.retryCount + "/" + this.maxRetries + ", interval=" + retryInterval + "ms)";
            console.log(this.getConnectedNodeId(), "trying to reconnect", status);
            this.printMessage("Trying to reconnect... " + status);
            this.retryTimer = setTimeout(() => {
                this.retryTimer = null;
                this.start(this.appsToSubscribe, this.nodeToSubscribe);
            }, retryInterval);
        } else {
            console.log(this.getConnectedNodeId(), "max connection attempts exceeded");
            this.printMessage("Max connection attempts exceeded.");
            this.notifyFailed();
            if (this.everConnected) {
                console.log(this.getConnectedNodeId(), "will keep retrying connection in background...");
                this.retryTimer = setTimeout(() => {
                    this.retryTimer = null;
                    this.retryCount = Math.max(0, this.maxRetries - 2);
                    this.start(this.appsToSubscribe, this.nodeToSubscribe);
                }, this.retryInterval * 2);
            }
        }
    }
}

/**
 * WebSocket implementation of the AppMon client.
 * In Gateway Mode, it manages a single physical connection for the entire cluster.
 *
 * @version 4.5
 * @last-modified 2026-12-29
 */
class WebsocketClient extends BaseClient {
    constructor(node, viewer, onSubscribed, onClosed, onFailed, isGatewayMode) {
        super(node, viewer, onSubscribed, onClosed, onFailed, isGatewayMode);
        this.heartbeatInterval = 50000;
        this.heartbeatTimer = null;
        this.socket = null;
        this.handshakeSuccessful = false;
        this.everConnected = false;
        this.established = false;
        this.connectStartTime = 0;
    }

    start(appsToSubscribe, nodeToSubscribe) {
        if (this.destroyed) return;
        this.stopped = false;
        this.nodeToSubscribe = nodeToSubscribe;
        this.appsToSubscribe = appsToSubscribe;
        this.openSocket();
    }

    stop() {
        super.stop();
        this.closeSocket();
        this.handshakeSuccessful = false;
    }

    destroy() {
        super.destroy();
        this.closeSocket(false);
        this.handshakeSuccessful = false;
    }

    isConnected() {
        return !this.stopped && !this.destroyed && !!(this.socket && this.socket.readyState === WebSocket.OPEN && this.handshakeSuccessful);
    }

    onResume() {
        this.unloading = false;
        if (this.destroyed || this.stopped || !this.everConnected) {
            return;
        }

        const now = Date.now();
        if (this.lastResumeReconnect && (now - this.lastResumeReconnect < 500)) {
            return;
        }

        if (this.socket && this.socket.readyState === WebSocket.CONNECTING) {
            if (this.connectStartTime && (now - this.connectStartTime > 5000)) {
                console.log(this.getConnectedNodeId(), "WebSocket connecting timed out while resuming, reconnecting immediately");
                this.closeSocket(true);
                this.reconnect(true);
            }
            return;
        }

        if (!this.socket || this.socket.readyState === WebSocket.CLOSING || this.socket.readyState === WebSocket.CLOSED || !this.handshakeSuccessful) {
            this.lastResumeReconnect = now;
            console.log(this.getConnectedNodeId(), "WebSocket disconnected while in background, reconnecting immediately");
            this.closeSocket(true);
            this.reconnect(true);
            return;
        }

        if (this.socket.readyState === WebSocket.OPEN) {
            this.sendPing();
            this.heartbeatPing();
        }
    }

    openSocket() {
        if (this.destroyed || this.stopped) return;
        this.closeSocket(false);
        this.connectStartTime = Date.now();
        const url = new URL(this.node.endpoint.path + "/appmon/websocket/" + this.node.endpoint.token, location.href);
        if (!this.isGatewayMode && this.node.port && (location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
            url.port = this.node.port;
        }
        url.protocol = url.protocol.replace("https:", "wss:").replace("http:", "ws:");

        console.log("connecting to websocket:", url.href);
        this.socket = new WebSocket(url.href);

        this.socket.onopen = () => {
            if (this.destroyed || this.stopped) {
                this.closeSocket(false);
                return;
            }
            this.handshakeSuccessful = true;
            this.everConnected = true;
            this.reconnecting = false;
            if (this.retryTimer) {
                clearTimeout(this.retryTimer);
                this.retryTimer = null;
            }
            console.log(this.getConnectedNodeId(), "websocket connected");

            // Connect to the current node
            this.subscribe();
            this.heartbeatPing();
            this.retryCount = 0;
        };

        this.socket.onmessage = (event) => {
            if (this.destroyed || this.stopped) return;
            if (typeof event.data !== "string") return;
            const msg = event.data;
            const idx = msg.indexOf(':');
            if (idx === -1) {
                console.warn("Invalid message format received:", msg);
                return;
            }

            const nodeId = msg.substring(0, idx);
            const message = msg.substring(idx + 1);

            // Standard control messages
            if (message.startsWith(":pong:")) {
                this.node.endpoint.token = message.substring(6);
                this.heartbeatPing();
                return;
            }

            if (message.startsWith(":subscribed:")) {
                if (this.isGatewayMode && !this.established) {
                    this.setConnectedNodeId(nodeId);
                }
                const alive = message.endsWith(":alive");
                this.establish(nodeId, alive);
                return;
            }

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
        };

        this.socket.onclose = (event) => {
            const wasHandshakeSuccessful = this.handshakeSuccessful;
            this.closeSocket(true);

            if (this.destroyed || this.stopped || this.unloading) {
                return;
            }

            if (!wasHandshakeSuccessful && !this.everConnected) {
                console.warn("WebSocket handshake failed. Code:", event.code);
                return;
            }

            this.notifyClosed();
            if (event.code === 1003) {
                console.warn("Websocket connection refused: ", event.code);
                this.printErrorMessage("Socket connection refused by server.");
                if (this.onRequireRebuild) {
                    setTimeout(() => this.onRequireRebuild(), 1000);
                }
                return;
            }
            if (event.code === 1011) {
                console.log("Websocket connection closed: ", event.code);
                this.printErrorMessage("Websocket connection closed due to server error.");
                return;
            }
            if (event.code === 1000 || this.retryCount === 0) {
                console.log("Websocket connection closed: ", event.code);
                this.printMessage("Websocket connection closed.");
            }
            if (event.code !== 1000) {
                this.reconnect();
            }
        };

        this.socket.onerror = (event) => {
            if (this.destroyed || this.stopped || this.unloading) {
                return;
            }
            console.error(this.getConnectedNodeId(), "websocket error:", event);
            if (!this.everConnected && this.node.endpoint.mode !== "polling") {
                this.node.endpoint.mode = "polling";
                if (this.isGatewayMode) {
                    for (let id in this.clusterNodes) {
                        const config = this.clusterNodes[id];
                        if (config && config.node && config.node.endpoint) {
                            config.node.endpoint.mode = "polling";
                        }
                    }
                }
                console.warn(this.getConnectedNodeId(), "webSocket is not supported. Switching to polling mode.");
                this.notifyFailed();
            } else {
                this.printErrorMessage("Could not connect to the WebSocket server.");
            }
        };
    }

    closeSocket(afterClosing) {
        this.established = false;
        this.connectStartTime = 0;
        if (this.socket) {
            const socket = this.socket;
            this.socket = null;
            socket.onopen = null;
            socket.onmessage = null;
            socket.onerror = null;
            socket.onclose = null;
            if (!afterClosing) {
                try {
                    socket.close(1000, "Normal closure");
                } catch (e) {
                    // ignore
                }
            }
        }
        if (this.heartbeatTimer) {
            clearTimeout(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
    }

    subscribe() {
        const options = ["command:subscribe"];
        options.push("timeZone:" + Intl.DateTimeFormat().resolvedOptions().timeZone);
        if (this.nodeToSubscribe) {
            options.push("nodeToSubscribe:" + this.nodeToSubscribe);
        }
        if (this.appsToSubscribe) {
            options.push("appsToSubscribe:" + this.appsToSubscribe);
        }
        this.sendCommand(options);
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

        const shouldSendEstablished = this.isGatewayMode ? !this.established : primary;
        if (shouldSendEstablished) {
            this.established = true;
            const options = ["command:established"];
            if (this.nodeToSubscribe) options.push("nodeToSubscribe:" + this.nodeToSubscribe);
            if (this.appsToSubscribe) options.push("appsToSubscribe:" + this.appsToSubscribe);
            this.sendCommand(options);
        }
        if (!alive) {
            const viewer = this.getViewer(nodeId);
            if (viewer) viewer.printErrorMessage("Node " + nodeId + " not alive");
        }
    }

    sendCommand(options, nodeId) {
        if (options && this.socket && this.socket.readyState === WebSocket.OPEN) {
            const arr = options.slice();
            arr.push("nodeId:" + (nodeId || this.getConnectedNodeId()));
            const cmd = arr.join(";");
            console.log("send", cmd);
            this.socket.send(cmd);
        }
    }

    heartbeatPing() {
        if (this.heartbeatTimer) {
            clearTimeout(this.heartbeatTimer);
        }
        this.heartbeatTimer = setTimeout(() => {
            this.sendPing();
        }, this.heartbeatInterval);
    }

    sendPing() {
        if (this.socket && this.socket.readyState === WebSocket.OPEN) {
            this.socket.send("command:ping");
        }
    }
}

/**
 * HTTP Polling implementation of the AppMon client.
 *
 * @version 4.5
 * @last-modified 2026-12-29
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

/**
 * Advanced Canvas-based particle engine for AppMon traffic visualization.
 * Handles tab visibility to prevent "bullet bursts" when returning to the tab.
 *
 * @version 4.5
 * @last-modified 2026-12-17
 */
class TrafficPainter {
    static LOG10_1001 = Math.log10(1001);
    static TWO_PI = Math.PI * 2;

    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.bullets = [];
        this.hasActiveBullets = false;
        this.animationId = null;
        this.isRunning = false;
        this.finishLineOffset = 0;

        this.enableBlackHole = options.enableBlackHole !== false;
        this.ejectRatio = 0;
        this.prismProgress = 0.0;
        this.prismAlpha = 1.0;
        this.currentLeftPrismX = 0;
        this.currentRightPrismX = 0;
        this.prismLineGrad = null;
        this.prismLineGradHeight = -1;
        this.blackHole = {
            radius: 14,
            gravityRadius: 140,
            angle: 0,
            pulse: 0,
            trappedCount: 0
        };

        this.resize();
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(this.canvas);
    }

    resize() {
        const rect = this.canvas.getBoundingClientRect();
        const w = Math.floor(rect.width);
        const h = Math.floor(rect.height);
        if (this.canvas.width !== w || this.canvas.height !== h) {
            this.canvas.width = w;
            this.canvas.height = h;
            this.prismLineGrad = null;
            this.prismLineGradHeight = -1;
        }
        this.updatePrismPositions();
        if (this.bullets.length > 0) {
            const finishLine = this.canvas.width - this.finishLineOffset;
            if (finishLine > 0) {
                const effectiveWidth = Math.max(finishLine, 300);
                const baseSpeed = Math.max(effectiveWidth / (900 / 16.6), 4.0);
                for (let i = 0; i < this.bullets.length; i++) {
                    const b = this.bullets[i];
                    if (b.speed < 1.0) {
                        b.speed = b.bhStage >= 2 ? b.postBhSpeed : (this.enableBlackHole ? baseSpeed : baseSpeed * (1 - (b.timeIntensity * 0.6)));
                        b.postBhSpeed = baseSpeed * (1 - (b.timeIntensity * 0.6)) * 1.25;
                    }
                }
            }
        }
        this.draw();
    }

    updatePrismPositions() {
        const finishLine = this.canvas.width - this.finishLineOffset;
        const bhX = finishLine * 0.5;
        const spreadDistance = 60;
        const prismOffset = this.blackHole.radius + 2 + spreadDistance;
        const leftActiveX = bhX - prismOffset;
        const rightActiveX = bhX + prismOffset;
        const leftParkedX = 15;
        const rightParkedX = Math.max(leftParkedX + 40, finishLine - 15);

        const p = this.prismProgress || 0.0;
        const ease = p * p * (3 - 2 * p);
        this.currentLeftPrismX = leftParkedX + (leftActiveX - leftParkedX) * ease;
        this.currentRightPrismX = rightParkedX + (rightActiveX - rightParkedX) * ease;
    }

    /**
     * Adds a new bullet to the painter.
     * @param {Object} data - Bullet data (error, elapsedTime, activityCount).
     * @param {Function} onArriving - Callback when bullet reaches the finish line.
     */
    addBullet(data, onArriving) {
        const elapsedTime = data.elapsedTime || 0;
        const activityCount = data.activityCount || 0;
        const hasError = !!(data.error);
        const sqlFlags = (data.sql && Array.isArray(data.sql.flags)) ? data.sql.flags : null;
        const hasSqlAnomaly = !!(sqlFlags && sqlFlags.length > 0);
        const sqlAnomalyColor = (sqlFlags && sqlFlags.includes("sql-error")) ? '#ff4d4f' : '#ff9f1c';
        const timeIntensity = Math.min(elapsedTime / 5000, 1);
        const activityIntensity = activityCount > 0
            ? Math.min(Math.log10(activityCount + 1) / TrafficPainter.LOG10_1001, 1)
            : 0;
        
        const initialSize = 3.0;
        const baseSize = initialSize + (timeIntensity * 4);
        const fullSize = baseSize + (activityIntensity * 4);
        const startSize = this.enableBlackHole ? initialSize : fullSize;
        const effectiveWidth = Math.max(this.canvas.width - this.finishLineOffset, 300);
        const baseSpeed = Math.max(effectiveWidth / (900 / 16.6), 4.0);
        const postBhSpeed = baseSpeed * (1 - (timeIntensity * 0.6)) * 1.25;
        const startSpeed = this.enableBlackHole ? baseSpeed : baseSpeed * (1 - (timeIntensity * 0.6));
        const finalColor = hasError ? '#ff0000' : (timeIntensity > 0.5 ? '#f1c40f' : '#11d539');
        const startColor = this.enableBlackHole ? (hasError ? '#ff0000' : '#11d539') : finalColor;
        const initY = Math.random() * (this.canvas.height - 20) + 10;

        const bullet = {
            x: -startSize,
            y: initY,
            initY: initY,
            targetY: initY,
            speed: startSpeed,
            postBhSpeed: postBhSpeed,
            initialSize: initialSize,
            baseSize: baseSize,
            fullSize: fullSize,
            size: startSize,
            renderSize: startSize,
            timeIntensity: timeIntensity,
            activeTimeIntensity: this.enableBlackHole ? 0 : timeIntensity,
            activityIntensity: activityIntensity,
            color: startColor,
            finalColor: finalColor,
            elapsedTime: Math.max(elapsedTime, 500),
            createdAt: Date.now(),
            arrived: false,
            arrivedTime: 0,
            impactPulse: 0,
            alpha: 1.0,
            bhStage: 0,
            transitFrames: 0,
            orbitAngle: 0,
            orbitRadius: 0,
            orbitSpeed: 0,
            hasSqlAnomaly: hasSqlAnomaly,
            sqlAnomalyColor: sqlAnomalyColor,
            onArriving: onArriving
        };
        this.bullets.push(bullet);
        this.hasActiveBullets = true;

        if (!this.isRunning) {
            this.start();
        }
    }

    start() {
        this.isRunning = true;
        this.lastTime = performance.now();
        const loop = (currentTime) => {
            if (document.hidden) {
                this.isRunning = false;
                return;
            }
            
            const deltaTime = Math.min((currentTime - this.lastTime) / 16.66, 3.0);
            this.lastTime = currentTime;

            this.update(deltaTime);
            this.draw();

            const isPrismAnimating = (this.bullets.length === 0 && (this.prismProgress > 0 || this.prismAlpha < 1.0));
            if (this.bullets.length > 0 || isPrismAnimating) {
                this.animationId = requestAnimationFrame(loop);
            } else {
                this.isRunning = false;
                this.draw();
            }
        };
        this.animationId = requestAnimationFrame(loop);
    }

    update(deltaTime) {
        const finishLine = this.canvas.width - this.finishLineOffset;
        const now = Date.now();
        const bhX = finishLine * 0.5;
        const bhY = this.canvas.height * 0.5;

        // 두 개의 유리막 사이 넓이 (전개 시 좌우 유리막 스팬)
        const spreadDistance = 60;
        const prismOffset = this.blackHole.radius + 2 + spreadDistance;
        const prismSpan = prismOffset * 2 + 30;
        const isNarrowTrack = finishLine < prismSpan;

        // 트랙의 넓이가 두 개의 유리막 넓이보다 좁은 경우:
        // 처음(대기 시)에는 양 끝에 보이고, 총알이 나타나면 유리막을 감춤 (페이드아웃)
        // 충분히 넓은 경우:
        // 총알이 나타나면 양 끝에서 중앙으로 슬라이딩 전개
        const hasActiveBullets = this.hasActiveBullets;
        const targetProgress = (!isNarrowTrack && hasActiveBullets) ? 1.0 : 0.0;
        const targetAlpha = (isNarrowTrack && hasActiveBullets) ? 0.0 : 1.0;

        // 슬라이딩 진행도 업데이트
        const deploySpeed = 0.14;  // 전개 속도: 총알 발생 시 신속히 블랙홀 옆으로 이동
        const retractSpeed = 0.05; // 복귀 속도: 총알 소멸 시 트랙 양 끝으로 우아하게 복귀
        const moveSpeed = targetProgress > this.prismProgress ? deploySpeed : retractSpeed;
        if (targetProgress > this.prismProgress) {
            this.prismProgress = Math.min(1.0, this.prismProgress + moveSpeed * deltaTime);
        } else if (targetProgress < this.prismProgress) {
            this.prismProgress = Math.max(0.0, this.prismProgress - moveSpeed * deltaTime);
        }

        // 투명도(Alpha) 업데이트 (좁은 트랙 감춤/표시 처리)
        const fadeOutSpeed = 0.15; // 총알 등장 시 신속히 페이드아웃
        const fadeInSpeed = 0.06;  // 총알 소멸 시 부드럽게 페이드인
        const alphaSpeed = targetAlpha < this.prismAlpha ? fadeOutSpeed : fadeInSpeed;
        if (targetAlpha > this.prismAlpha) {
            this.prismAlpha = Math.min(1.0, this.prismAlpha + alphaSpeed * deltaTime);
        } else if (targetAlpha < this.prismAlpha) {
            this.prismAlpha = Math.max(0.0, this.prismAlpha - alphaSpeed * deltaTime);
        }

        this.updatePrismPositions();

        let trappedCount = 0;
        let nextHasActiveBullets = false;

        for (let i = this.bullets.length - 1; i >= 0; i--) {
            const b = this.bullets[i];

            if (!b.arrived) {
                // 비정상 표류 총알 안전 폐기 (10초 이상 미도착 시 강제 종료)
                if (b.createdAt && now - b.createdAt > 10000) {
                    if (b.onArriving) b.onArriving();
                    const lastIdx = this.bullets.length - 1;
                    if (i !== lastIdx) this.bullets[i] = this.bullets[lastIdx];
                    this.bullets.pop();
                    continue;
                }
                nextHasActiveBullets = true;

                if (this.enableBlackHole && finishLine > 120) {
                    if (b.bhStage === 0) {
                        const distToBh = bhX - b.x;
                        const leftGateX = this.currentLeftPrismX;

                        if (distToBh <= Math.max(b.speed * deltaTime, 6)) {
                            b.x = bhX;
                            b.y = bhY;
                            b.bhStage = 1;
                            const minFrames = 4;
                            const maxFrames = 50;
                            b.transitFrames = Math.round(minFrames + b.timeIntensity * (maxFrames - minFrames));
                            b.orbitAngle = Math.random() * Math.PI * 2;
                            b.orbitSpeed = (0.12 + Math.random() * 0.08) * (Math.random() < 0.5 ? 1 : -1);
                            b.orbitRadius = (this.blackHole.radius * 0.75) * (0.25 + Math.random() * 0.75);
                            b.renderSize = Math.max(1.2, Math.min(2.5, b.baseSize * 0.4));
                            b.color = b.finalColor;
                            this.blackHole.pulse = Math.max(this.blackHole.pulse, 0.6);
                        } else if (b.x >= leftGateX) {
                            // 좌측 유리막을 통과하면서 블랙홀 인력 영역으로 유선형 진입
                            const pullDist = Math.max(10, bhX - leftGateX);
                            const pullProgress = Math.min(1.0, Math.max(0.0, (b.x - leftGateX) / pullDist));
                            const easePull = Math.pow(pullProgress, 1.8);
                            b.y = (b.initY || bhY) + (bhY - (b.initY || bhY)) * easePull;
                            if (distToBh < 35) {
                                b.renderSize = Math.max(0.6, b.size * (distToBh / 35));
                            }
                            b.x += b.speed * deltaTime;
                        } else {
                            // 좌측 유리막에 도달하기 전까지는 완전한 수평 평행 비행
                            b.y = b.initY || bhY;
                            b.x += b.speed * deltaTime;
                        }
                    } else if (b.bhStage === 1) {
                        trappedCount++;
                        b.transitFrames -= deltaTime;
                        b.orbitAngle += b.orbitSpeed * deltaTime;
                        b.x = bhX + Math.cos(b.orbitAngle) * b.orbitRadius;
                        b.y = bhY + Math.sin(b.orbitAngle) * b.orbitRadius;

                        if (b.transitFrames <= 0) {
                            b.bhStage = 2;
                            b.size = b.fullSize;
                            b.activeTimeIntensity = b.timeIntensity;
                            b.color = b.finalColor;

                            // 프리즘 레인 확산 (Prism Lane Dispersion):
                            // 황금비(Golden Ratio: 0.61803398875) 기반 저변위 수열(Low-Discrepancy Sequence)
                            this.ejectRatio = ((this.ejectRatio || 0) + 0.61803398875) % 1.0;
                            const minY = 14;
                            const maxY = this.canvas.height - 14;
                            b.targetY = minY + this.ejectRatio * (maxY - minY);

                            // 1. 사출 시작 위치: 블랙홀 출구 테두리
                            const halfH = (this.canvas.height - 24) * 0.5;
                            const ejectAngle = (b.targetY - bhY) / (halfH || 1);
                            b.ejectStartX = bhX + this.blackHole.radius + 2;
                            b.ejectStartY = bhY + Math.sin(ejectAngle * 0.45) * (this.blackHole.radius * 0.6);

                            b.x = b.ejectStartX;
                            b.y = b.ejectStartY;
                            b.renderSize = 0.8;
                            b.speed = b.postBhSpeed;
                            this.blackHole.pulse = Math.max(this.blackHole.pulse, 0.5);
                        }
                    } else if (b.bhStage === 2) {
                        // 2. 분산 구간: 블랙홀 출구에서 우측 유리막(currentRightPrismX)까지 부채꼴로 퍼져나감
                        const rightGateX = isNarrowTrack 
                            ? Math.min(this.currentRightPrismX, b.ejectStartX + Math.max(20, (finishLine - b.ejectStartX) * 0.6))
                            : this.currentRightPrismX;
                        const totalSpread = Math.max(15, rightGateX - b.ejectStartX);
                        const progress = Math.min(1.0, Math.max(0.0, (b.x - b.ejectStartX) / totalSpread));
                        // Smoothstep S-Curve: 우측 유리막 지점에 도달할 때 완벽한 수평 레인으로 정렬
                        const ease = progress * progress * (3 - 2 * progress);
                        b.y = b.ejectStartY + (b.targetY - b.ejectStartY) * ease;
                        b.renderSize = Math.min(b.size, 0.8 + (b.size - 0.8) * Math.min(1.0, progress * 2.0));
                        b.x += b.speed * deltaTime;

                        if (progress >= 1.0 || b.x >= rightGateX) {
                            // 우측 유리막을 통과하는 순간 분산 완료 및 수평 레인 정렬 완료!
                            b.y = b.targetY;
                            b.renderSize = b.size;
                            b.bhStage = 3; // 이후 도착선까지 완전한 평행 수평 비행!
                        }
                    } else {
                        // 3. 우측 유리막 통과 후: 독립 레인에서 완전한 수평 평행 비행 (개수 즉시 가늠!)
                        b.y = b.targetY;
                        b.x += b.speed * deltaTime;
                    }
                } else {
                    b.x += b.speed * deltaTime;
                }

                if (b.x >= finishLine) {
                    b.x = finishLine;
                    b.renderSize = b.size;
                    b.arrived = true;
                    b.arrivedTime = now;
                    b.impactPulse = 1.0;
                }
            } else {
                if (b.impactPulse > 0) {
                    b.impactPulse -= 0.05 * deltaTime;
                }

                const stayElapsed = now - b.arrivedTime;
                if (stayElapsed > b.elapsedTime + 200) {
                    b.alpha -= 0.04 * deltaTime;
                    if (b.alpha <= 0) {
                        if (b.onArriving) b.onArriving();
                        const lastIdx = this.bullets.length - 1;
                        if (i !== lastIdx) this.bullets[i] = this.bullets[lastIdx];
                        this.bullets.pop();
                    }
                }
            }
        }
        this.hasActiveBullets = nextHasActiveBullets;

        if (this.enableBlackHole && finishLine > 120) {
            this.blackHole.trappedCount = trappedCount;
            const speedBoost = Math.min(trappedCount * 0.006, 0.10);
            this.blackHole.angle += (0.04 + speedBoost) * deltaTime;
            if (this.blackHole.pulse > 0) {
                this.blackHole.pulse -= 0.08 * deltaTime;
                if (this.blackHole.pulse < 0) this.blackHole.pulse = 0;
            }
        }
    }

    draw() {
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

        const finishLine = this.canvas.width - this.finishLineOffset;
        const hasBlackHole = this.enableBlackHole && finishLine > 120;
        if (hasBlackHole) {
            const bhX = finishLine * 0.5;
            const bhY = this.canvas.height * 0.5;
            this.drawBlackHole(bhX, bhY);
            this.drawPrism(this.currentLeftPrismX);
            this.drawPrism(this.currentRightPrismX);
        }

        for (let i = 0; i < this.bullets.length; i++) {
            const b = this.bullets[i];

            // 0. Bullets trapped inside the black hole (swirling mini photons)
            if (b.bhStage === 1) {
                this.ctx.globalAlpha = b.alpha * 0.85;
                this.ctx.fillStyle = b.color;
                this.ctx.beginPath();
                this.ctx.arc(b.x, b.y, b.renderSize, 0, Math.PI * 2);
                this.ctx.fill();

                this.ctx.fillStyle = '#fff';
                this.ctx.beginPath();
                this.ctx.arc(b.x, b.y, Math.max(0.6, b.renderSize * 0.45), 0, Math.PI * 2);
                this.ctx.fill();
                continue;
            }

            this.ctx.globalAlpha = b.alpha;
            
            const drawSize = b.arrived ? b.size * (1 + b.impactPulse * 0.3) : b.renderSize;

            // 1. Aura (Glow) - high performance alternative to shadowBlur
            this.ctx.fillStyle = b.color;
            this.ctx.beginPath();
            const activeTimeIntensity = hasBlackHole ? b.activeTimeIntensity : b.timeIntensity;
            let auraSize = drawSize * (1.2 + activeTimeIntensity + (b.arrived ? b.impactPulse : 0));
            this.ctx.globalAlpha = b.alpha * 0.3;
            this.ctx.arc(b.x, b.y, auraSize, 0, Math.PI * 2);
            this.ctx.fill();

            // 2. Main Bullet Body
            this.ctx.globalAlpha = b.alpha;
            this.ctx.beginPath();
            this.ctx.arc(b.x, b.y, drawSize, 0, Math.PI * 2);
            this.ctx.fill();

            if (b.hasSqlAnomaly && (!hasBlackHole || b.bhStage >= 2)) {
                this.ctx.strokeStyle = b.sqlAnomalyColor;
                this.ctx.lineWidth = 1.4;
                this.ctx.beginPath();
                this.ctx.arc(b.x, b.y, drawSize + 1.2, 0, Math.PI * 2);
                this.ctx.stroke();
            }

            // 3. Activity Glow (Hot Core) - apply only after exiting the black hole
            const canShowActivity = !hasBlackHole || b.bhStage >= 2;
            if (canShowActivity && b.activityIntensity > 0.3) {
                const coreSize = drawSize * (0.3 + b.activityIntensity * 0.4);
                this.ctx.fillStyle = '#fff';
                this.ctx.beginPath();
                this.ctx.arc(b.x, b.y, coreSize, 0, Math.PI * 2);
                this.ctx.fill();
            }
        }
        this.ctx.globalAlpha = 1.0;
    }

    drawBlackHole(cx, cy) {
        const pulse = this.blackHole.pulse;
        const trappedCount = this.blackHole.trappedCount || 0;
        const trappedBoost = Math.min(trappedCount * 0.04, 0.45);
        const r = this.blackHole.radius * (1 + pulse * 0.25 + trappedBoost * 0.15);

        this.ctx.save();

        // 1. External Accretion Aura (Soft violet / energetic magenta glow when holding bullets)
        this.ctx.beginPath();
        this.ctx.arc(cx, cy, r * (2.4 + trappedBoost * 0.6), 0, Math.PI * 2);
        const auraAlpha = Math.min(0.12 + trappedCount * 0.015, 0.30);
        this.ctx.fillStyle = trappedCount > 5 
            ? `rgba(220, 80, 255, ${auraAlpha})` 
            : `rgba(120, 70, 255, ${auraAlpha})`;
        this.ctx.fill();

        // 2. Pulse Shockwave Ring when bullet is absorbed/ejected or highly populated
        if (pulse > 0.05) {
            this.ctx.beginPath();
            this.ctx.arc(cx, cy, r * (1.8 + (1 - pulse) * 1.2), 0, Math.PI * 2);
            this.ctx.strokeStyle = `rgba(0, 240, 255, ${pulse * 0.6})`;
            this.ctx.lineWidth = 1.5;
            this.ctx.stroke();
        }

        // 3. Swirling Accretion Arcs (Rotating space distortion)
        this.ctx.translate(cx, cy);
        this.ctx.rotate(this.blackHole.angle);

        // Cyan / Gold Arc (Heats up as trapped bullets increase)
        this.ctx.beginPath();
        this.ctx.arc(0, 0, r * 1.5, 0, Math.PI * 1.15);
        this.ctx.strokeStyle = trappedCount > 8 ? 'rgba(255, 190, 40, 0.9)' : 'rgba(0, 229, 255, 0.75)';
        this.ctx.lineWidth = 2 + Math.min(trappedCount * 0.08, 1.2);
        this.ctx.stroke();

        // Magenta / Violet Arc
        this.ctx.beginPath();
        this.ctx.arc(0, 0, r * 1.75, Math.PI, Math.PI * 2.25);
        this.ctx.strokeStyle = 'rgba(217, 70, 239, 0.65)';
        this.ctx.lineWidth = 1.5;
        this.ctx.stroke();

        this.ctx.restore();

        // 4. Event Horizon (Black Void Core)
        this.ctx.beginPath();
        this.ctx.arc(cx, cy, r, 0, Math.PI * 2);
        this.ctx.fillStyle = '#060b17';
        this.ctx.fill();

        // 5. Photon Ring (Crisp boundary highlight)
        this.ctx.beginPath();
        this.ctx.arc(cx, cy, r, 0, Math.PI * 2);
        this.ctx.strokeStyle = trappedCount > 5 ? 'rgba(255, 210, 120, 0.95)' : 'rgba(100, 210, 255, 0.9)';
        this.ctx.lineWidth = 1.5;
        this.ctx.stroke();
    }

    drawPrism(px) {
        if (this.prismAlpha <= 0.001) return;
        const h = this.canvas.height;
        this.ctx.save();
        if (this.prismAlpha < 1.0) {
            this.ctx.globalAlpha = this.prismAlpha;
        }

        // 1. 반투명 프리즘 유리막 본체 (Ambient Glass Sheet)
        const glassGrad = this.ctx.createLinearGradient(px - 3, 0, px + 3, 0);
        glassGrad.addColorStop(0, 'rgba(0, 229, 255, 0.04)');
        glassGrad.addColorStop(0.5, 'rgba(217, 70, 239, 0.14)');
        glassGrad.addColorStop(1, 'rgba(0, 229, 255, 0.04)');

        this.ctx.fillStyle = glassGrad;
        this.ctx.fillRect(px - 3, 6, 6, h - 12);

        // 2. 프리즘 크리스탈 엣지 (세로 광선 굴절선)
        if (!this.prismLineGrad || this.prismLineGradHeight !== h) {
            const lineGrad = this.ctx.createLinearGradient(0, 6, 0, h - 6);
            lineGrad.addColorStop(0, 'rgba(0, 240, 255, 0.0)');
            lineGrad.addColorStop(0.15, 'rgba(0, 240, 255, 0.45)');
            lineGrad.addColorStop(0.5, 'rgba(235, 130, 255, 0.85)');
            lineGrad.addColorStop(0.85, 'rgba(0, 240, 255, 0.45)');
            lineGrad.addColorStop(1, 'rgba(0, 240, 255, 0.0)');
            this.prismLineGrad = lineGrad;
            this.prismLineGradHeight = h;
        }

        this.ctx.strokeStyle = this.prismLineGrad;
        this.ctx.lineWidth = 1.5;
        this.ctx.beginPath();
        this.ctx.moveTo(px, 6);
        this.ctx.lineTo(px, h - 6);
        this.ctx.stroke();

        // 3. 내부 광학 굴절 하이라이트 (미세 투과 반사선)
        this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
        this.ctx.lineWidth = 0.8;
        this.ctx.beginPath();
        this.ctx.moveTo(px + 1, 14);
        this.ctx.lineTo(px + 1, h - 14);
        this.ctx.stroke();

        // 4. 상·하단 사이버네틱 마운트 핀
        this.ctx.fillStyle = 'rgba(0, 240, 255, 0.7)';
        this.ctx.fillRect(px - 4, 6, 8, 2);
        this.ctx.fillRect(px - 4, h - 8, 8, 2);

        this.ctx.restore();
    }

    clear() {
        this.bullets = [];
        this.hasActiveBullets = false;
        if (!this.isRunning && (this.prismProgress > 0 || this.prismAlpha < 1.0)) {
            this.start();
        } else {
            this.draw();
        }
    }

    destroy() {
        if (this.animationId) cancelAnimationFrame(this.animationId);
        this.resizeObserver.disconnect();
    }
}

/**
 * The chart component for the AppMon dashboard.
 * Responsible for rendering and updating individual charts using Chart.js.
 *
 * @version 4.5
 * @last-modified 2026-12-17
 */
class DashboardChart {
    constructor(container, eventId) {
        this.container = container && container.nodeType ? container : (container && container[0] ? container[0] : null);
        this.eventId = eventId;
        this.chart = null;
        this.dateUnit = null;
        this.dateOffset = null;
        this.themeObserver = null;
        this.updateScheduled = false;
        this.selectedXIndex = null;
        this.isTableView = false;
        this.isDropdownOpen = false;
        this.controlsAbortController = null;
        this.interactionAbortController = null;
        this.tableAbortController = null;
    }

    isDarkMode() {
        return document.documentElement.getAttribute("data-bs-theme") === "dark" ||
               document.body.classList.contains("dark-mode");
    }

    getThemeColors() {
        const isDark = this.isDarkMode();
        if (isDark) {
            return {
                tooltipBg: "rgba(23, 32, 42, 0.95)",
                tooltipTitle: "#c4cbd2",
                tooltipBody: "#9ca8b6",
                tooltipBorder: "rgba(255, 255, 255, 0.10)",
                crosshair: "rgba(200, 210, 225, 0.35)",
                gridLine: "#252b30"
            };
        } else {
            return {
                tooltipBg: "rgba(255, 255, 255, 0.96)",
                tooltipTitle: "#0f172a",
                tooltipBody: "#334155",
                tooltipBorder: "rgba(0, 0, 0, 0.12)",
                crosshair: "rgba(100, 116, 139, 0.45)",
                gridLine: "#e4e4e4"
            };
        }
    }

    getResponsiveFontSize(chartWidth, type = "tick") {
        const width = chartWidth || (this.container ? this.container.clientWidth : 0);
        if (type === "title") {
            if (width > 0 && width < 450) return 10;
            if (width > 0 && width < 768) return 11;
            return 12;
        }
        if (type === "tooltip") {
            if (width > 0 && width < 450) return 11;
            return 12;
        }
        // tick label
        if (width > 0 && width < 380) return 9;
        if (width > 0 && width < 520) return 10;
        if (width > 0 && width < 768) return 11;
        return 12;
    }

    observeThemeChange() {
        if (this.themeObserver) return;
        if (typeof window !== "undefined" && window.MutationObserver) {
            this.themeObserver = new MutationObserver((mutations) => {
                for (const m of mutations) {
                    if (m.type === "attributes") {
                        this.applyTheme();
                        break;
                    }
                }
            });
            this.themeObserver.observe(document.documentElement, {
                attributes: true,
                attributeFilter: ["data-bs-theme"]
            });
            if (document.body) {
                this.themeObserver.observe(document.body, {
                    attributes: true,
                    attributeFilter: ["class"]
                });
            }
        }
    }

    applyTheme() {
        if (!this.chart) return;
        const theme = this.getThemeColors();
        const tt = this.chart.options.plugins && this.chart.options.plugins.tooltip;
        if (tt) {
            tt.backgroundColor = theme.tooltipBg;
            tt.titleColor = theme.tooltipTitle;
            tt.bodyColor = theme.tooltipBody;
            tt.borderColor = theme.tooltipBorder;
        }
        if (this.chart.options.scales.y && this.chart.options.scales.y.grid) {
            this.chart.options.scales.y.grid.color = theme.gridLine;
        }
        this.chart.update("none");
    }

    isDrawn() {
        return (this.chart !== null);
    }

    getLabels() {
        return (this.chart ? this.chart.data.labels : []);
    }

    getDataset(index) {
        return (this.chart ? this.chart.data.datasets[index].data : []);
    }

    ensureCanvas() {
        if (!this.container) return null;
        let canvas = this.container.querySelector("canvas");
        if (!canvas) {
            canvas = document.createElement("canvas");
            this.container.appendChild(canvas);
        }
        canvas.style.touchAction = "manipulation";
        return canvas;
    }

    ensureControls() {
        if (!this.container) return null;
        if (this.controlsAbortController) {
            this.controlsAbortController.abort();
        }
        this.controlsAbortController = new AbortController();
        const signal = this.controlsAbortController.signal;

        const controls = this.container.querySelector(".chart-zoom-controls");
        if (!controls) return null;

        const btnZoomIn = controls.querySelector(".btn-zoom-in");
        if (btnZoomIn) {
            btnZoomIn.addEventListener("click", (e) => {
                e.stopPropagation();
                const center = this.getSelectedOrVisibleCenter();
                this.zoomIn(center);
            }, { signal });
        }
        const btnZoomOut = controls.querySelector(".btn-zoom-out");
        if (btnZoomOut) {
            btnZoomOut.addEventListener("click", (e) => {
                e.stopPropagation();
                this.zoomOut();
            }, { signal });
        }
        const btnZoomReset = controls.querySelector(".btn-zoom-reset");
        if (btnZoomReset) {
            btnZoomReset.addEventListener("click", (e) => {
                e.stopPropagation();
                this.resetZoom();
            }, { signal });
        }

        const dropdown = controls.querySelector(".chart-options-dropdown");
        if (dropdown) {
            dropdown.addEventListener("show.bs.dropdown", () => {
                this.isDropdownOpen = true;
                this.container.classList.add("show-controls");
            }, { signal });
            dropdown.addEventListener("hidden.bs.dropdown", () => {
                this.isDropdownOpen = false;
                if (!this.isZoomed() && !this.isTableView) {
                    this.container.classList.remove("show-controls");
                    this.updateControls();
                }
            }, { signal });
        }

        // Fallback only if Bootstrap JS is not available
        if (typeof bootstrap === "undefined" || !bootstrap.Dropdown) {
            const btnOptions = controls.querySelector(".btn-chart-options");
            const menu = controls.querySelector(".dropdown-menu");
            if (btnOptions && menu) {
                btnOptions.addEventListener("click", (e) => {
                    e.stopPropagation();
                    menu.classList.toggle("show");
                }, { signal });
            }
        }

        const optViewTable = controls.querySelector(".option-view-table");
        if (optViewTable) {
            optViewTable.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.closeDropdown();
                this.toggleTableView();
            }, { signal });
        }
        const optDownloadCsv = controls.querySelector(".option-download-csv");
        if (optDownloadCsv) {
            optDownloadCsv.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.closeDropdown();
                this.downloadCsv();
            }, { signal });
        }
        const optDownloadPng = controls.querySelector(".option-download-png");
        if (optDownloadPng) {
            optDownloadPng.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.closeDropdown();
                this.downloadPng();
            }, { signal });
        }

        return controls;
    }

    closeDropdown() {
        if (!this.container) return;
        const controls = this.container.querySelector(".chart-zoom-controls");
        if (!controls) return;
        const btn = controls.querySelector(".btn-chart-options");
        if (btn && typeof bootstrap !== "undefined" && bootstrap.Dropdown) {
            const instance = bootstrap.Dropdown.getInstance(btn);
            if (instance) instance.hide();
        }
        const menu = controls.querySelector(".dropdown-menu");
        if (menu) menu.classList.remove("show");
    }

    getIndexFromClientX(clientX, canvas) {
        if (!canvas || !this.chart || !this.chart.scales || !this.chart.scales.x || !this.chart.chartArea) {
            return null;
        }
        const rect = canvas.getBoundingClientRect();
        const xOffset = clientX - rect.left;
        const chartArea = this.chart.chartArea;
        // Clamp to chartArea so tapping near y-axis or outer padding resolves to edge index
        const clampedX = Math.max(chartArea.left, Math.min(chartArea.right, xOffset));
        const index = Math.round(this.chart.scales.x.getValueForPixel(clampedX));
        const total = this.chart.data && this.chart.data.labels ? this.chart.data.labels.length : 0;
        if (!isNaN(index) && index >= 0 && index < total) {
            return index;
        }
        return null;
    }

    getSelectedOrVisibleCenter() {
        if (!this.chart || !this.chart.data || !this.chart.data.labels) return null;
        const total = this.chart.data.labels.length;
        if (total <= 1) return null;
        const currMin = this.chart.options.scales.x.min != null ? this.chart.options.scales.x.min : 0;
        const currMax = this.chart.options.scales.x.max != null ? this.chart.options.scales.x.max : total - 1;
        if (this.selectedXIndex != null && this.selectedXIndex >= currMin && this.selectedXIndex <= currMax) {
            return this.selectedXIndex;
        }
        return null;
    }

    bindInteractionEvents(canvas) {
        if (!canvas || !this.container) return;
        if (this.interactionAbortController) {
            this.interactionAbortController.abort();
        }
        this.interactionAbortController = new AbortController();
        const signal = this.interactionAbortController.signal;

        let lastTapTime = 0;
        let lastTapX = 0;
        let lastTapY = 0;
        let touchStartX = 0;
        let touchStartY = 0;
        let lastTouchZoomTime = 0;

        canvas.addEventListener("touchstart", (e) => {
            const touch = e.touches ? e.touches[0] : null;
            if (touch) {
                touchStartX = touch.clientX;
                touchStartY = touch.clientY;
            }
        }, { passive: true, signal });

        canvas.addEventListener("touchcancel", () => {
            lastTapTime = 0;
        }, { passive: true, signal });

        canvas.addEventListener("touchend", (e) => {
            const touch = e.changedTouches ? e.changedTouches[0] : null;
            if (!touch) return;

            // If the finger moved significantly during touch, treat as scroll, not tap
            const moveDist = Math.hypot(touch.clientX - touchStartX, touch.clientY - touchStartY);
            if (moveDist > 15) {
                lastTapTime = 0;
                return;
            }

            const now = Date.now();
            const timeDiff = now - lastTapTime;
            const dist = Math.hypot(touch.clientX - lastTapX, touch.clientY - lastTapY);

            // Record selected point on tap
            const tappedIndex = this.getIndexFromClientX(touch.clientX, canvas);
            if (tappedIndex !== null) {
                this.selectedXIndex = tappedIndex;
            }

            // Show zoom controls on first tap
            this.showControls();

            // Mobile double tap threshold: 450ms and 36px tolerance
            if (timeDiff < 450 && dist < 36) {
                if (e.cancelable) {
                    e.preventDefault();
                }
                const index = (tappedIndex !== null) ? tappedIndex : this.getIndexFromClientX(touch.clientX, canvas);
                if (index !== null) {
                    this.selectedXIndex = index;
                    this.zoomIn(index);
                    lastTouchZoomTime = now;
                }
                lastTapTime = 0;
                return;
            }

            lastTapTime = now;
            lastTapX = touch.clientX;
            lastTapY = touch.clientY;
        }, { passive: false, signal });

        canvas.addEventListener("click", (e) => {
            const index = this.getIndexFromClientX(e.clientX, canvas);
            if (index !== null) {
                this.selectedXIndex = index;
            }
            this.showControls();
        }, { signal });

        canvas.addEventListener("dblclick", (e) => {
            // Prevent synthetic dblclick fired shortly after touchend double-tap
            if (Date.now() - lastTouchZoomTime < 600) {
                return;
            }
            const index = this.getIndexFromClientX(e.clientX, canvas);
            if (index !== null) {
                this.selectedXIndex = index;
                this.zoomIn(index);
            }
        }, { signal });

        // Hide controls on click outside when not zoomed
        document.addEventListener("pointerdown", (e) => {
            if (this.container && !this.container.contains(e.target)) {
                this.closeDropdown();
                if (!this.isZoomed() && !this.isTableView && !this.isDropdownOpen) {
                    this.container.classList.remove("show-controls");
                    this.updateControls();
                }
            }
        }, { signal });
    }

    showControls() {
        if (!this.container) return;
        this.container.classList.add("show-controls");
        this.updateControls();
    }

    updateControls() {
        if (!this.container) return;
        const controls = this.container.querySelector(".chart-zoom-controls");
        if (!controls) return;

        // Hide chart zoom/options controls completely when in table view
        if (this.isTableView) {
            controls.style.display = "none";
            return;
        }

        const zoomed = this.isZoomed();
        const shouldShow = zoomed || this.isDropdownOpen || this.container.classList.contains("show-controls");
        this.container.classList.toggle("is-zoomed", zoomed);

        if (shouldShow) {
            controls.style.display = "inline-flex";
        } else {
            controls.style.display = "";
        }

        if (this.chart && this.chart.data && this.chart.data.labels) {
            const total = this.chart.data.labels.length;
            const min = this.chart.options.scales.x.min != null ? this.chart.options.scales.x.min : 0;
            const max = this.chart.options.scales.x.max != null ? this.chart.options.scales.x.max : total - 1;
            const range = max - min;
            const minRange = Math.min(8, total - 1);

            const btnZoomIn = controls.querySelector(".btn-zoom-in");
            const btnZoomOut = controls.querySelector(".btn-zoom-out");
            const btnZoomReset = controls.querySelector(".btn-zoom-reset");
            if (btnZoomIn) btnZoomIn.disabled = (range <= minRange);
            if (btnZoomOut) btnZoomOut.disabled = !zoomed;
            if (btnZoomReset) btnZoomReset.disabled = !zoomed;
        }
    }

    toggleTableView() {
        if (!this.container) return;
        this.isTableView = !this.isTableView;
        if (this.isTableView) {
            this.container.classList.add("is-table-view");
            this.renderTable();
        } else {
            this.container.classList.remove("is-table-view");
        }
        this.updateControls();
    }

    renderTable() {
        if (!this.container) return;
        if (this.tableAbortController) {
            this.tableAbortController.abort();
        }
        this.tableAbortController = new AbortController();
        const signal = this.tableAbortController.signal;

        let tableWrap = this.container.querySelector(".chart-table-wrap");
        if (!tableWrap) {
            tableWrap = document.createElement("div");
            tableWrap.className = "chart-table-wrap";
            this.container.appendChild(tableWrap);
        }

        if (!this.chart || !this.chart.data || !this.chart.data.labels) {
            tableWrap.innerHTML = '<button type="button" class="btn btn-close-table bi bi-x-lg" title="Close table view"></button><div class="chart-table-body pt-3"><div class="text-muted p-2 text-center">No data available</div></div>';
            const closeBtn = tableWrap.querySelector(".btn-close-table");
            if (closeBtn) {
                closeBtn.addEventListener("click", (e) => {
                    e.stopPropagation();
                    this.toggleTableView();
                }, { signal });
            }
            setTimeout(() => {
                if (this.isTableView) {
                    this.toggleTableView();
                }
            }, 2200);
            return;
        }

        const labels = this.chart.data.labels;
        const ds1 = this.chart.data.datasets[0] || { label: "Data 1", data: [] };
        const ds2 = this.chart.data.datasets[1] || null;

        let html = '<div class="chart-table-body">';
        html += '<table class="table table-sm table-striped table-hover">';
        html += '<thead><tr>';
        html += '<th class="col-date">Date / Time</th>';
        html += `<th class="text-end col-val1">${this.escapeHtml(ds1.label || "Value 1")}</th>`;
        if (ds2) {
            html += `<th class="text-end col-val2">${this.escapeHtml(ds2.label || "Value 2")}</th>`;
        }
        html += `<th class="text-end"><button type="button" class="btn btn-close-table bi bi-x-lg" title="Close table view"></button></th>`;
        html += '</tr></thead><tbody>';

        for (let i = 0; i < labels.length; i++) {
            const formattedDate = this.formatDateTime(labels[i]);
            const val1 = ds1.data[i] != null ? Number(ds1.data[i]).toLocaleString() : "-";
            html += `<tr><td>${formattedDate}</td><td class="text-end">${val1}</td>`;
            if (ds2) {
                const val2 = ds2.data[i] != null ? Number(ds2.data[i]).toLocaleString() : "-";
                html += `<td class="text-end">${val2}</td>`;
            }
            html += '<td></td></tr>';
        }
        html += '</tbody></table></div>';
        tableWrap.innerHTML = html;

        const closeBtn = tableWrap.querySelector(".btn-close-table");
        if (closeBtn) {
            closeBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                this.toggleTableView();
            }, { signal });
        }
    }

    formatDateTime(labelStr) {
        const datetime = dayjs(labelStr);
        if (!datetime.isValid()) return labelStr;
        switch (this.dateUnit) {
            case "day":
                return datetime.format("YYYY-MM-DD HH:00");
            case "week":
                return datetime.format("YYYY-MM-DD (ddd)");
            case "month":
                return datetime.format("YYYY-MM-DD");
            case "hour":
                return datetime.format("YYYY-MM-DD HH:00");
            case "year":
                return datetime.format("YYYY-MM");
            default:
                return datetime.format("YYYY-MM-DD HH:mm:ss");
        }
    }

    escapeHtml(str) {
        if (!str) return "";
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    downloadCsv() {
        if (!this.chart || !this.chart.data || !this.chart.data.labels || this.chart.data.labels.length === 0) {
            return;
        }

        const labels = this.chart.data.labels;
        const ds1 = this.chart.data.datasets[0] || { label: "Data 1", data: [] };
        const ds2 = this.chart.data.datasets[1] || null;

        let csv = `"Date/Time","${(ds1.label || "Data 1").replace(/"/g, '""')}"`;
        if (ds2) {
            csv += `,"${(ds2.label || "Data 2").replace(/"/g, '""')}"`;
        }
        csv += "\r\n";

        for (let i = 0; i < labels.length; i++) {
            const formattedDate = this.formatDateTime(labels[i]);
            const val1 = ds1.data[i] != null ? ds1.data[i] : 0;
            csv += `"${formattedDate}",${val1}`;
            if (ds2) {
                const val2 = ds2.data[i] != null ? ds2.data[i] : 0;
                csv += `,${val2}`;
            }
            csv += "\r\n";
        }

        const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${this.eventId}-chart-${dayjs().format("YYYYMMDD-HHmmss")}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    }

    downloadPng() {
        if (!this.chart || !this.container) return;
        const canvas = this.container.querySelector("canvas");
        if (!canvas) return;

        const isDark = this.isDarkMode();
        const bgColor = isDark ? "#000000" : "#ffffff";

        const offCanvas = document.createElement("canvas");
        offCanvas.width = canvas.width;
        offCanvas.height = canvas.height;
        const ctx = offCanvas.getContext("2d");
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, offCanvas.width, offCanvas.height);
        ctx.drawImage(canvas, 0, 0);

        const dataUrl = offCanvas.toDataURL("image/png");
        const link = document.createElement("a");
        link.href = dataUrl;
        link.download = `${this.eventId}-chart-${dayjs().format("YYYYMMDD-HHmmss")}.png`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    }

    isZoomed() {
        if (!this.chart || !this.chart.data || !this.chart.data.labels) return false;
        const total = this.chart.data.labels.length;
        if (total <= 1) return false;
        const xOpts = this.chart.options.scales.x;
        const min = (xOpts && xOpts.min != null ? xOpts.min : 0);
        const max = (xOpts && xOpts.max != null ? xOpts.max : total - 1);
        return (min > 0 || max < total - 1);
    }

    zoomIn(centerIndex = null) {
        if (!this.chart || !this.chart.data || !this.chart.data.labels) return;
        const total = this.chart.data.labels.length;
        if (total <= 1) return;

        let currMin = this.chart.options.scales.x.min != null ? this.chart.options.scales.x.min : 0;
        let currMax = this.chart.options.scales.x.max != null ? this.chart.options.scales.x.max : total - 1;
        let currRange = currMax - currMin;

        const minRange = Math.min(8, total - 1);
        if (currRange <= minRange) {
            // Reset to full view if already at maximum zoom level
            this.resetZoom();
            return;
        }

        const newRange = Math.max(minRange, Math.round(currRange * 0.5));
        const center = (centerIndex != null && centerIndex >= 0 && centerIndex < total)
            ? centerIndex
            : Math.round((currMin + currMax) / 2);

        let newMin = Math.round(center - newRange / 2);
        let newMax = newMin + newRange;

        if (newMin < 0) {
            newMin = 0;
            newMax = Math.min(total - 1, newRange);
        } else if (newMax >= total) {
            newMax = total - 1;
            newMin = Math.max(0, total - 1 - newRange);
        }

        this.chart.options.scales.x.min = newMin;
        this.chart.options.scales.x.max = newMax;
        this.chart.update("none");
        this.updateControls();
    }

    zoomOut() {
        if (!this.chart || !this.chart.data || !this.chart.data.labels) return;
        if (!this.isZoomed()) return;

        const total = this.chart.data.labels.length;
        let currMin = this.chart.options.scales.x.min != null ? this.chart.options.scales.x.min : 0;
        let currMax = this.chart.options.scales.x.max != null ? this.chart.options.scales.x.max : total - 1;
        let currRange = currMax - currMin;

        const newRange = Math.round(currRange / 0.5);
        if (newRange >= total - 1) {
            this.resetZoom();
            return;
        }

        const center = Math.round((currMin + currMax) / 2);
        let newMin = Math.round(center - newRange / 2);
        let newMax = newMin + newRange;

        if (newMin < 0) {
            newMin = 0;
            newMax = Math.min(total - 1, newRange);
        } else if (newMax >= total) {
            newMax = total - 1;
            newMin = Math.max(0, total - 1 - newRange);
        }

        this.chart.options.scales.x.min = newMin;
        this.chart.options.scales.x.max = newMax;
        this.chart.update("none");
        this.updateControls();
    }

    resetZoom() {
        if (this.chart) {
            delete this.chart.options.scales.x.min;
            delete this.chart.options.scales.x.max;
            this.selectedXIndex = null;
            this.chart.update("none");
            if (this.container) {
                this.container.classList.remove("is-zoomed", "show-controls");
            }
            this.updateControls();
        }
    }

    draw(dateUnit, labels, data1, data2) {
        this.destroy();
        const canvas = this.ensureCanvas();
        if (!canvas) return;
        this.ensureControls();
        this.bindInteractionEvents(canvas);

        let dataLabel1;
        let borderColor1;
        let backgroundColor1;
        let gradientStart1;
        let dataLabel2;
        let borderColor2;
        let backgroundColor2;
        switch (this.eventId) {
            case "activity":
                dataLabel1 = "Activities";
                borderColor1 = "#4493c8";
                backgroundColor1 = "#cce0fa";
                gradientStart1 = "rgba(68, 147, 200, 0.35)";
                dataLabel2 = "Errors";
                borderColor2 = "#ff6384";
                backgroundColor2 = "#ff6384";
                break;
            case "session":
                dataLabel1 = "Sessions";
                borderColor1 = "#44c577";
                backgroundColor1 = "#bcefd0";
                gradientStart1 = "rgba(68, 197, 119, 0.35)";
                dataLabel2 = (dateUnit ? "Peak Users" : "Active Users");
                borderColor2 = "#9b59b6";
                backgroundColor2 = "#ebdcf2";
                break;
            default:
                dataLabel1 = "";
                dataLabel2 = "";
                borderColor1 = "#4493c8";
                backgroundColor1 = "#cce0fa";
                gradientStart1 = "rgba(68, 147, 200, 0.35)";
                borderColor2 = "#ff6384";
                backgroundColor2 = "#ff6384";
        }

        const chartType = (!dateUnit ? "line" : "bar");
        const theme = this.getThemeColors();
        this.observeThemeChange();

        this.chart = new Chart(canvas, {
            type: chartType,
            plugins: [
                {
                    id: 'crosshairGuideline',
                    afterDraw: (chart) => {
                        if (chart.tooltip && typeof chart.tooltip.getActiveElements === "function") {
                            const activeElements = chart.tooltip.getActiveElements();
                            if (activeElements && activeElements.length > 0) {
                                const ctx = chart.ctx;
                                const x = activeElements[0].element.x;
                                const topY = chart.scales.y.top;
                                const bottomY = chart.scales.y.bottom;
                                ctx.save();
                                ctx.beginPath();
                                ctx.setLineDash([3, 3]);
                                ctx.moveTo(x, topY);
                                ctx.lineTo(x, bottomY);
                                ctx.lineWidth = 1;
                                ctx.strokeStyle = this.getThemeColors().crosshair;
                                ctx.stroke();
                                ctx.restore();
                            }
                        }
                    }
                }
            ],
            options: {
                responsive: true,
                maintainAspectRatio: false,
                animation: false,
                interaction: {
                    mode: 'index',
                    intersect: false
                },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        enabled: true,
                        reverse: (this.eventId === "activity"),
                        mode: 'index',
                        intersect: false,
                        filter: (tooltipItem) => (tooltipItem.raw !== null && tooltipItem.raw !== undefined),
                        padding: 10,
                        boxPadding: 4,
                        cornerRadius: 6,
                        backgroundColor: theme.tooltipBg,
                        titleColor: theme.tooltipTitle,
                        titleFont: (context) => ({
                            size: this.getResponsiveFontSize(context.chart?.width, "tooltip"),
                            weight: 'bold'
                        }),
                        bodyColor: theme.tooltipBody,
                        bodyFont: (context) => ({
                            size: this.getResponsiveFontSize(context.chart?.width, "tick")
                        }),
                        borderColor: theme.tooltipBorder,
                        borderWidth: 1,
                        callbacks: {
                            title: (tooltip) => {
                                const datetime = dayjs(labels[tooltip[0].dataIndex]);
                                switch (dateUnit) {
                                    case "day":
                                        return datetime.format("YYYY-MM-DD HH:00");
                                    case "week":
                                        return datetime.format("YYYY-MM-DD (ddd)");
                                    case "month":
                                        return datetime.format("YYYY-MM-DD");
                                    case "hour":
                                        return datetime.format("LL HH:00");
                                    case "year":
                                        return datetime.format("YYYY-MM");
                                    default:
                                        return datetime.format("LLL");
                                }
                            },
                            label: (tooltipItem) => {
                                const val = tooltipItem.parsed.y;
                                const label = tooltipItem.dataset.label || '';
                                return label + ": " + (val != null ? Number(val).toLocaleString() : 0);
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        display: true,
                        ticks: {
                            font: (context) => ({
                                size: this.getResponsiveFontSize(context.chart?.width, "tick")
                            }),
                            autoSkip: (dateUnit === "month"),
                            includeBounds: false,
                            callback: (value, index) => {
                                const datetime = dayjs(labels[value]);
                                const datetime2 = (value > 0 ? dayjs(labels[value - 1]) : null);
                                switch (dateUnit) {
                                    case "day":
                                        return datetime.format("HH:00");
                                    case "week":
                                        return datetime.format("ddd (M/D)");
                                    case "month":
                                        return datetime.format("D");
                                    case "hour":
                                        return (index === 0 || (datetime2 && !datetime.isSame(datetime2, "day")))
                                            ? datetime.format("M/D HH:00")
                                            : datetime.format("HH:00");
                                    case "year":
                                        return datetime.format("MMM");
                                    default: // 5m.
                                        return (index === 0 || (datetime2 && !datetime.isSame(datetime2, "day")))
                                            ? datetime.format("M/D HH:mm")
                                            : datetime.format("HH:mm");
                                }
                            }
                        },
                        stacked: (this.eventId === "activity"),
                        grid: chartType === "line" ? {
                            color: (ctx) => (this.eventId === "activity" && data2[ctx.tick.value] > 0 ? "#ff6384" : this.getThemeColors().gridLine)
                        } : {}
                    },
                    y: {
                        display: true,
                        title: {
                            display: true,
                            text: (this.eventId === "session" ? `${dataLabel1} / ${dataLabel2}` : dataLabel1),
                            font: (context) => ({
                                size: this.getResponsiveFontSize(context.chart?.width, "title")
                            })
                        },
                        ticks: {
                            font: (context) => ({
                                size: this.getResponsiveFontSize(context.chart?.width, "tick")
                            })
                        },
                        suggestedMin: 0,
                        suggestedMax: 5,
                        stacked: (this.eventId === "activity"),
                        grid: {
                            color: () => this.getThemeColors().gridLine
                        }
                    }
                }
            },
            data: {
                labels: labels,
                datasets: [
                    chartType === "line" ? {
                        label: dataLabel1,
                        data: data1,
                        fill: true,
                        borderColor: borderColor1,
                        backgroundColor: (context) => {
                            const chart = context.chart;
                            const { ctx, chartArea } = chart;
                            if (!chartArea) return backgroundColor1;
                            const gradient = ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                            gradient.addColorStop(0, gradientStart1);
                            gradient.addColorStop(1, "rgba(255, 255, 255, 0.0)");
                            return gradient;
                        },
                        borderWidth: 1.8,
                        tension: 0.35,
                        pointStyle: false,
                        pointHoverRadius: 4,
                        order: 2
                    } : {
                        label: dataLabel1,
                        data: data1,
                        minBarLength: 2,
                        fill: true,
                        borderWidth: 1,
                        borderColor: borderColor1,
                        backgroundColor: borderColor1,
                        borderSkipped: false,
                        order: 2
                    },
                    this.eventId === "session" ? {
                        label: dataLabel2,
                        data: data2,
                        type: "line",
                        fill: false,
                        borderWidth: 2,
                        tension: 0.35,
                        borderColor: borderColor2,
                        backgroundColor: borderColor2,
                        pointStyle: (chartType === "bar" ? "circle" : false),
                        pointRadius: (chartType === "bar" ? 2.5 : 0),
                        pointHoverRadius: 5,
                        pointBackgroundColor: borderColor2,
                        pointBorderColor: "#ffffff",
                        pointBorderWidth: 1.5,
                        order: 1
                    } : {
                        label: dataLabel2,
                        data: data2,
                        type: chartType,
                        fill: true,
                        borderWidth: 1,
                        borderColor: borderColor2,
                        backgroundColor: backgroundColor2,
                        borderSkipped: false,
                        showLine: false,
                        pointStyle: false,
                        order: 1
                    }
                ]
            }
        });

        this.dateUnit = dateUnit;
        this.updateControls();
    }

    setData(labels, data1, data2) {
        if (this.chart) {
            this.chart.data.labels = labels;
            this.chart.data.datasets[0].data = data1;
            this.chart.data.datasets[1].data = data2;
            if (this.isZoomed()) {
                const total = labels.length;
                if (this.chart.options.scales.x.max >= total) {
                    this.resetZoom();
                } else {
                    this.updateControls();
                }
            }
            this.update();
            if (this.isTableView) {
                this.renderTable();
            }
        }
    }

    /**
     * Applies real-time rollup data to the chart.
     * Recognizes date-formatted labels and accumulates values in real time.
     * @param {string} label - ISO 8601 date string
     * @param {number} delta - Primary data delta (e.g. activities or sessions)
     * @param {number|null} aux - Secondary/auxiliary data delta (e.g. errors or active users)
     * @param {boolean} isGroupView - Whether this chart is in group view (accumulate)
     * @param {string|null} dateUnit - Date unit ("hour", "day", "month", "year", or null for realtime)
     */
    applyRollup(label, delta, aux, isGroupView = false, dateUnit = null) {
        if (!this.chart || !label) return;

        const chartLabels = this.chart.data.labels;
        const chartData1 = this.chart.data.datasets[0].data;
        const chartData2 = this.chart.data.datasets[1].data;
        if (!chartLabels) return;

        const incomingDate = dayjs(label);
        if (!incomingDate.isValid()) return;

        const activeDateUnit = dateUnit || this.dateUnit;
        const normalizedIncoming = activeDateUnit
            ? incomingDate.startOf(activeDateUnit)
            : incomingDate.startOf("minute");

        // Search backward from the latest labels
        let targetIndex = -1;
        for (let i = chartLabels.length - 1; i >= 0; i--) {
            const existingLabel = chartLabels[i];
            if (existingLabel === label) {
                targetIndex = i;
                break;
            }
            const existingDate = dayjs(existingLabel);
            const normalizedExisting = activeDateUnit
                ? existingDate.startOf(activeDateUnit)
                : existingDate.startOf("minute");
            if (normalizedExisting.isSame(normalizedIncoming)) {
                targetIndex = i;
                break;
            }
            if (normalizedExisting.isBefore(normalizedIncoming)) {
                break;
            }
        }

        if (targetIndex !== -1) {
            chartData1[targetIndex] = (chartData1[targetIndex] || 0) + (delta || 0);
            if (chartData2[targetIndex] !== null && aux !== null && aux !== undefined) {
                chartData2[targetIndex] = (chartData2[targetIndex] || 0) + aux;
            }
        } else {
            const newLabelStr = activeDateUnit ? normalizedIncoming.toISOString() : label;
            const lastIndex = chartLabels.length - 1;
            const lastDate = (lastIndex >= 0 ? dayjs(chartLabels[lastIndex]) : null);
            const normalizedLast = (lastDate ? (activeDateUnit ? lastDate.startOf(activeDateUnit) : lastDate.startOf("minute")) : null);

            if (!normalizedLast || normalizedIncoming.isAfter(normalizedLast)) {
                chartLabels.push(newLabelStr);
                chartData1.push(delta || 0);
                chartData2.push(aux !== null && aux !== undefined ? aux : null);
            } else {
                let insertIndex = chartLabels.length;
                for (let i = chartLabels.length - 1; i >= 0; i--) {
                    const d = dayjs(chartLabels[i]);
                    const normD = activeDateUnit ? d.startOf(activeDateUnit) : d.startOf("minute");
                    if (normD.isBefore(normalizedIncoming)) {
                        insertIndex = i + 1;
                        break;
                    }
                    if (i === 0) {
                        insertIndex = 0;
                    }
                }
                chartLabels.splice(insertIndex, 0, newLabelStr);
                chartData1.splice(insertIndex, 0, delta || 0);
                chartData2.splice(insertIndex, 0, aux !== null && aux !== undefined ? aux : null);
            }
        }
    }

    update() {
        if (this.chart) {
            this.chart.update();
            if (this.isTableView) {
                this.renderTable();
            }
        }
    }

    requestUpdate() {
        if (this.updateScheduled) return;
        this.updateScheduled = true;
        requestAnimationFrame(() => {
            this.updateScheduled = false;
            if (this.chart) {
                this.chart.update("none");
                if (this.isTableView) {
                    this.renderTable();
                }
            }
        });
    }

    destroy() {
        this.updateScheduled = false;
        if (this.themeObserver) {
            this.themeObserver.disconnect();
            this.themeObserver = null;
        }
        if (this.controlsAbortController) {
            this.controlsAbortController.abort();
            this.controlsAbortController = null;
        }
        if (this.interactionAbortController) {
            this.interactionAbortController.abort();
            this.interactionAbortController = null;
        }
        if (this.tableAbortController) {
            this.tableAbortController.abort();
            this.tableAbortController = null;
        }
        if (this.chart) {
            this.chart.destroy();
            this.chart = null;
        }
        this.selectedXIndex = null;
        this.isTableView = false;
        this.isDropdownOpen = false;
        if (this.container) {
            this.container.classList.remove("is-zoomed", "show-controls", "is-table-view");
            const tableWrap = this.container.querySelector(".chart-table-wrap");
            if (tableWrap) {
                tableWrap.remove();
            }
        }
        this.updateControls();
    }
}

/**
 * The viewer component for the AppMon dashboard.
 * Responsible for rendering monitoring data, including logs, metrics, and charts.
 *
 * @version 4.5
 * @last-modified 2026-12-26
 */
class DashboardViewer {
    constructor(sampleInterval, options = {}) {
        this.flagsUrl = options.flagsUrl || "https://cdn.jsdelivr.net/gh/aspectran/aspectran-assets@main/assets/countries/flags/";
        this.onRenderUptime = options.onRenderUptime || null;

        this.isGroupView = false;
        this.groupId = null;

        this.client = null;
        this.enable = false;
        this.visible = false;

        this.displays = {};
        this.painters = {};
        this.charts = {};
        this.consoles = {};
        this.indicators = {};

        this.sampleInterval = sampleInterval;
        this.maxBullets = options.maxBullets || 500;
        this.activeBulletCount = 0;

        this.activitiesByNode = {};
        this.currentActivityCounts = {};

        this.tempResidentInactiveSecs = 30;
        this.sessionStatsByNode = {};
        this.sessionFilterByDisplay = {};

        this.cachedCanvasWidth = 0;
        this.rollupsByNode = {};
        this.rawActivityChartDataByApp = {};
        this.rawSessionChartDataByApp = {};

        this.maxSessionCards = options.maxSessionCards || 500;
        this.maxSqlTraces = options.maxSqlTraces || 100;
        this.maxConsoleBuffer = options.maxConsoleBuffer || 5000;
        this.maxConsoleDomLines = options.maxConsoleDomLines || 10000;
        this.maxConsoleDomTrimThreshold = this.maxConsoleDomLines + 500;

        this.uiFlushFrameId = null;
        this.pendingActivityStatus = {};
        this.dirtyActivityStatus = new Set();
        this.dirtyCurrentCounts = new Set();
        this.pendingBlinkIndicators = new Set();
        this.indicatorLastBlinkAt = new WeakMap();
        this.indicatorBlinkTimers = new WeakMap();
        this.pendingOverflowArrivals = {};
        this.overflowArrivalTimer = null;
        this.activityStatusDomCache = {};
        this.sessionStateByElement = new WeakMap();
        this.activeSessionStates = new Set();
        this.sessionSweepTimer = null;
        this.pendingSessionMetaDisplays = new Set();
        this.sessionMetaFlushFrameId = null;

        this.consoleStateByElement = new WeakMap();
        this.samplingTimerStateByElement = new WeakMap();
        this.sessionTableAbortByBox = new WeakMap();
        this.formattedDateCache = new Map();
        this.sqlTraceDisplays = {};
        this.sqlTracesByKey = {};
        this.dirtySqlTraces = new Set();
    }

    unwrapElement(target) {
        if (!target) return null;
        return target.nodeType ? target : (target[0] || null);
    }

    onNodeLeft(nodeId) {
        if (this.isGroupView && nodeId) {
            const targetNodeId = String(nodeId);
            for (let exporterKey in this.activitiesByNode) {
                delete this.activitiesByNode[exporterKey][nodeId];
                this.printActivityStatus(exporterKey, this.aggregateActivities(exporterKey));
            }
            for (let exporterKey in this.sessionStatsByNode) {
                delete this.sessionStatsByNode[exporterKey][nodeId];
                this.printSessionEventData(null, exporterKey, this.aggregateSessionStats(exporterKey));
            }
            for (let exporterKey in this.rollupsByNode) {
                const labelMap = this.rollupsByNode[exporterKey];
                if (labelMap) {
                    for (let label in labelMap) {
                        delete labelMap[label][nodeId];
                    }
                }
            }
            for (let key in this.displays) {
                if (key.includes(":event:session")) {
                    const displayEl = this.displays[key];
                    const state = this.getSessionDisplayState(displayEl);
                    if (state && state.entries.size > 0) {
                        const toRemove = [];
                        for (const entry of state.entries.values()) {
                            if (entry.nodeId === targetNodeId) {
                                toRemove.push(entry);
                            }
                        }
                        for (let i = 0; i < toRemove.length; i++) {
                            this.removeSessionEntry(state, toRemove[i]);
                        }
                    } else if (displayEl) {
                        const sessionsEl = displayEl.querySelector("ul.sessions");
                        if (sessionsEl) {
                            const items = sessionsEl.querySelectorAll(`li[data-node-id="${CSS.escape(targetNodeId)}"]`);
                            for (let i = 0; i < items.length; i++) {
                                items[i].remove();
                            }
                        }
                    }
                    this.updateActiveUserCount(displayEl);
                    this.updateSessionNodeFilterButtons(displayEl);
                }
            }
        }
    }

    setIsGroupView(flag, groupId) {
        this.isGroupView = !!flag;
        this.groupId = groupId || null;
    }

    setClient(client) {
        this.client = client;
    }

    setEnable(flag) {
        if (this.enable === !!flag) return;
        this.enable = !!flag;
        if (this.enable) {
            this.resetAllInterimTimers();
        }
    }

    setVisible(flag) {
        this.visible = !!flag;
        if (!this.visible) {
            this.clearBullets();
        }
    }

    putDisplay(appId, eventId, displayEl) {
        const el = this.unwrapElement(displayEl);
        if (!el) return;
        const key = appId + ":event:" + eventId;
        this.displays[key] = el;
        if (eventId === "activity" && el.classList.contains("track-box")) {
            const canvas = el.querySelector(".traffic-canvas");
            if (canvas) {
                this.painters[key] = new TrafficPainter(canvas);
            }
        }
    }

    putSqlTraceDisplay(appId, eventId, displayEl) {
        const el = this.unwrapElement(displayEl);
        if (!el) return;
        const key = appId + ":event:" + eventId;
        this.sqlTraceDisplays[key] = el;
        this.dirtySqlTraces.add(key);
        this.scheduleUiFlush();
    }

    putChart(appId, eventId, chartEl) {
        const el = this.unwrapElement(chartEl);
        if (!el) return;
        const key = appId + ":data:" + eventId;
        this.charts[key] = new DashboardChart(el, eventId);
    }

    putConsole(appId, logId, consoleEl) {
        const el = this.unwrapElement(consoleEl);
        if (!el) return;
        const key = appId + ":log:" + logId;
        this.consoles[key] = el;
        this.getConsoleState(el);
        this.printInitialGroupLogMessage(key);
    }

    putIndicator(appId, exporterType, exporterName, indicatorEl) {
        const el = this.unwrapElement(indicatorEl);
        if (!el) return;
        this.indicators[appId + ":" + exporterType + ":" + exporterName] = el;
    }

    getDisplay(key) {
        return this.displays[key] || null;
    }

    getChart(key) {
        return this.charts[key] || null;
    }

    getConsole(key) {
        return this.consoles[key] || null;
    }

    getIndicator(key) {
        return this.indicators[key] || null;
    }

    updateCanvasWidth() {
        this.cachedCanvasWidth = 0;
    }

    resetCurrentActivityCounts() {
        this.currentActivityCounts = {};
        for (let key in this.indicators) {
            if (key.includes(":event:activity")) {
                this.printCurrentActivityCount(key, 0);
            }
        }
        this.clearBullets();
    }

    clearAllSessions() {
        for (let key in this.displays) {
            if (key.includes(":event:session")) {
                const displayEl = this.displays[key];
                const state = this.getSessionDisplayState(displayEl);
                if (state) {
                    state.entries.clear();
                    state.tempResidentByIpKey.clear();
                    state.tempResidentEntries.clear();
                    state.inactiveEntries.clear();
                    state.dirtyCountEntries.clear();
                    if (state.sessionsEl) {
                        state.sessionsEl.textContent = "";
                    }
                } else if (displayEl) {
                    const sessionsEl = displayEl.querySelector("ul.sessions");
                    if (sessionsEl) sessionsEl.textContent = "";
                }
                this.updateActiveUserCount(displayEl);
                if (this.isGroupView) {
                    this.updateSessionNodeFilterButtons(displayEl);
                }
                if (displayEl && displayEl.classList.contains("is-table-view")) {
                    this.renderSessionTable(displayEl);
                }
            }
        }
    }

    getConsoleState(consoleEl) {
        const el = this.unwrapElement(consoleEl);
        if (!el) return null;
        let state = this.consoleStateByElement.get(el);
        if (!state) {
            state = {
                el,
                consoleBoxEl: el.closest(".console-box"),
                buffer: [],
                prevBuffer: [],
                prevAnchor: null,
                timer: null,
                prevTimer: null
            };
            this.consoleStateByElement.set(el, state);
        }
        return state;
    }

    refreshConsole(consoleEl) {
        if (consoleEl) {
            const el = this.unwrapElement(consoleEl);
            if (el) {
                this.appendToConsole(el, true);
            }
        } else {
            for (let key in this.consoles) {
                const el = this.consoles[key];
                if (el && el.dataset.pause !== "true") {
                    this.appendToConsole(el, true);
                }
            }
        }
    }

    clearConsole(consoleEl) {
        const el = this.unwrapElement(consoleEl);
        if (!el) return;
        const state = this.getConsoleState(el);
        if (state) {
            if (state.timer) {
                clearTimeout(state.timer);
                state.timer = null;
            }
            if (state.prevTimer) {
                clearTimeout(state.prevTimer);
                state.prevTimer = null;
            }
            state.buffer.length = 0;
            state.prevBuffer.length = 0;
            state.prevAnchor = null;
        }
        el.textContent = "";
        if (this.isGroupView) {
            for (let key in this.consoles) {
                if (this.consoles[key] === el) {
                    this.printInitialGroupLogMessage(key);
                    break;
                }
            }
        }
    }

    clearAllConsoles() {
        for (let key in this.consoles) {
            this.clearConsole(this.consoles[key]);
        }
    }

    setLoading(appId, isLoading) {
        if (isLoading) {
            delete this.rawActivityChartDataByApp[appId];
            delete this.rawSessionChartDataByApp[appId];
        }
        for (let key in this.charts) {
            if (key.startsWith(appId + ":")) {
                const dashboardChart = this.charts[key];
                const chartBox = dashboardChart.container ? dashboardChart.container.closest(".chart-box") : null;
                const overlay = chartBox ? chartBox.querySelector(".loading-overlay") : null;
                if (overlay) {
                    overlay.style.display = isLoading ? "flex" : "none";
                }
            }
        }
    }

    printInitialGroupLogMessage(key) {
        if (this.isGroupView) {
            this.printMessage("Listening for live log events from all cluster nodes...", key);
        }
    }

    pushConsoleBuffer(buffer, item) {
        buffer.push(item);
        if (buffer.length >= this.maxConsoleBuffer * 1.5) {
            buffer.splice(0, buffer.length - this.maxConsoleBuffer);
        }
    }

    printMessage(message, consoleName) {
        if (consoleName) {
            const consoleEl = this.getConsole(consoleName);
            if (consoleEl) {
                const state = this.getConsoleState(consoleEl);
                this.pushConsoleBuffer(state.buffer, { html: message, className: "event ellipses" });
                this.appendToConsole(consoleEl);
            }
        } else {
            for (let key in this.consoles) {
                this.printMessage(message, key);
            }
        }
    }

    printErrorMessage(message, consoleName) {
        if (consoleName || !Object.keys(this.consoles).length) {
            const consoleEl = this.getConsole(consoleName);
            if (consoleEl) {
                const state = this.getConsoleState(consoleEl);
                this.pushConsoleBuffer(state.buffer, { html: message, className: "event error" });
                this.appendToConsole(consoleEl);
            }
        } else {
            for (let key in this.consoles) {
                this.printErrorMessage(message, key);
            }
        }
    }

    prepareToLoadPrevious(consoleEl) {
        const el = this.unwrapElement(consoleEl);
        if (!el) return 0;
        const loadedLines = el.querySelectorAll(":scope > div:not(.event)").length;

        if (el.dataset.tailing === "true") {
            el.dataset.tailing = "false";
            const consoleBox = el.closest(".console-box");
            if (consoleBox) {
                const tailingSwitch = consoleBox.querySelector(".tailing-switch");
                const tailingStatus = consoleBox.querySelector(".tailing-status");
                if (tailingStatus) tailingStatus.classList.remove("on");
                if (tailingSwitch) {
                    tailingSwitch.setAttribute("title", tailingSwitch.dataset.titleOff || "");
                }
            }
        }

        const state = this.getConsoleState(el);
        state.prevAnchor = el.firstChild || null;

        return loadedLines;
    }

    createConsoleLineElement(item) {
        const div = document.createElement("div");
        if (typeof item === "string") {
            div.textContent = item;
        } else if (item.nodeId !== undefined) {
            const badge = document.createElement("span");
            badge.className = "node-badge";
            badge.title = item.nodeId;
            badge.textContent = item.nodeId;
            div.appendChild(badge);
            div.appendChild(document.createTextNode(item.text));
        } else {
            if (item.html) div.innerHTML = item.html;
            else div.textContent = item.text || "";
            if (item.className) div.className = item.className;
        }
        return div;
    }

    flushConsoleBuffer(state) {
        const el = state.el;
        const buffer = state.buffer;
        if (!el || buffer.length === 0) return;

        if (buffer.length > this.maxConsoleBuffer) {
            buffer.splice(0, buffer.length - this.maxConsoleBuffer);
        }

        const fragment = document.createDocumentFragment();
        for (let i = 0; i < buffer.length; i++) {
            fragment.appendChild(this.createConsoleLineElement(buffer[i]));
        }
        buffer.length = 0;
        el.appendChild(fragment);

        if (el.childElementCount > this.maxConsoleDomTrimThreshold) {
            const excess = el.childElementCount - this.maxConsoleDomLines;
            if (excess > 0 && el.children[excess - 1]) {
                const range = document.createRange();
                range.setStartBefore(el.firstElementChild);
                range.setEndAfter(el.children[excess - 1]);
                range.deleteContents();
            }
        }

        if (el.dataset.tailing === "true") {
            el.scrollTop = el.scrollHeight;
        }
    }

    appendToConsole(consoleEl, forceFlush = false) {
        const el = this.unwrapElement(consoleEl);
        if (!el) return;
        const state = this.getConsoleState(el);
        if (!state) return;

        if (forceFlush) {
            if (state.timer) {
                clearTimeout(state.timer);
                state.timer = null;
            }
            if (el.getClientRects().length > 0) {
                this.flushConsoleBuffer(state);
            }
            return;
        }

        if (state.timer) {
            return;
        }

        state.timer = setTimeout(() => {
            state.timer = null;
            // Defer DOM insertions and layout reads while console tab/node is hidden
            if (el.getClientRects().length === 0) {
                return;
            }
            this.flushConsoleBuffer(state);
        }, 200);
    }

    prependToConsole(consoleEl, noAnchoring) {
        const el = this.unwrapElement(consoleEl);
        if (!el) return;
        const state = this.getConsoleState(el);
        if (!state) return;

        if (state.prevTimer) {
            clearTimeout(state.prevTimer);
        }
        state.prevTimer = setTimeout(() => {
            state.prevTimer = null;
            requestAnimationFrame(() => {
                const buffer = state.prevBuffer;
                if (buffer && buffer.length > 0) {
                    const oldScrollHeight = el.scrollHeight;
                    const oldScrollTop = el.scrollTop;

                    const fragment = document.createDocumentFragment();
                    for (let i = 0; i < buffer.length; i++) {
                        fragment.appendChild(this.createConsoleLineElement(buffer[i]));
                    }
                    buffer.length = 0;

                    if (noAnchoring) {
                        el.prepend(fragment);
                        el.scrollTop = 0;
                        state.prevAnchor = null;
                    } else {
                        const anchor = state.prevAnchor;
                        if (anchor && anchor.parentNode === el) {
                            el.insertBefore(fragment, anchor);
                        } else {
                            el.appendChild(fragment);
                        }
                        el.scrollTop = oldScrollTop + (el.scrollHeight - oldScrollHeight);
                    }
                }
            });
        }, 50);
    }

    processMessage(nodeId, message) {
        const idx1 = message.indexOf(":");
        const idx2 = (idx1 !== -1 ? message.indexOf(":", idx1 + 1) : -1);
        const idx3 = (idx2 !== -1 ? message.indexOf(":", idx2 + 1) : -1);
        if (idx3 === -1) {
            return;
        }

        const appId = message.substring(0, idx1);
        let exporterType = message.substring(idx1 + 1, idx2);
        const exporterName = message.substring(idx2 + 1, idx3);

        let subType = "";
        const slashIdx = exporterType.indexOf("/");
        if (slashIdx !== -1) {
            subType = exporterType.substring(slashIdx + 1);
            exporterType = exporterType.substring(0, slashIdx);
        }

        const exporterKey = appId + ":" + exporterType + ":" + exporterName;
        const messageContent = message.substring(idx3 + 1);

        switch (exporterType) {
            case "event":
                if (exporterName === "_indicate") {
                    this.indicate(nodeId, appId, exporterType, exporterName);
                    return;
                }
                if (messageContent.length) {
                    const eventData = JSON.parse(messageContent);
                    if (subType === "trace") {
                        this.processSqlTrace(nodeId, appId, exporterKey, eventData);
                    } else {
                        this.processEventData(nodeId, appId, exporterType, exporterName, exporterKey, eventData);
                    }
                }
                break;
            case "log":
                this.processLogMessage(nodeId, appId, exporterType, exporterName, exporterKey, messageContent, subType);
                break;
            case "data":
                if (messageContent.length) {
                    if (subType === "chart") {
                        const chartData = JSON.parse(messageContent);
                        this.processChartData(nodeId, appId, exporterType, exporterName, exporterKey, chartData);
                    }
                }
                break;
        }
    }

    processLogMessage(nodeId, appId, exporterType, logId, exporterKey, messageContent, subType) {
        this.indicate(nodeId, appId, exporterType, logId);
        const consoleEl = this.getConsole(exporterKey);
        if (!consoleEl) return;

        const state = this.getConsoleState(consoleEl);
        const isGroupWithNode = (this.isGroupView && nodeId);
        const nodeLabel = isGroupWithNode ? String(nodeId) : null;

        if (subType === "p") {
            if (messageContent) {
                const lines = messageContent.split("\n");
                for (let i = 0; i < lines.length; i++) {
                    state.prevBuffer.push(isGroupWithNode ? { nodeId: nodeLabel, text: lines[i] } : lines[i]);
                }
                this.prependToConsole(consoleEl);
            } else {
                const msg = (isGroupWithNode ? `[${nodeLabel}] ` : "") + "No more logs to load.";
                state.prevBuffer.push({ html: this.escapeHtml(msg), className: "event ellipses" });
                this.prependToConsole(consoleEl, true);
                if (state.consoleBoxEl) {
                    const loadPrevBtn = state.consoleBoxEl.querySelector(".load-previous");
                    if (loadPrevBtn) loadPrevBtn.style.display = "none";
                }
            }
        } else if (consoleEl.dataset.pause !== "true") {
            if (messageContent.includes("\n")) {
                const lines = messageContent.split("\n");
                for (let i = 0; i < lines.length; i++) {
                    this.pushConsoleBuffer(state.buffer, isGroupWithNode ? { nodeId: nodeLabel, text: lines[i] } : lines[i]);
                }
            } else {
                this.pushConsoleBuffer(state.buffer, isGroupWithNode ? { nodeId: nodeLabel, text: messageContent } : messageContent);
            }
            this.appendToConsole(consoleEl);
        }
    }

    processEventData(nodeId, appId, exporterType, eventId, exporterKey, eventData) {
        switch (eventId) {
            case "activity":
                this.indicate(nodeId, appId, exporterType, eventId);
                if (eventData.activities) {
                    if (this.isGroupView && nodeId) {
                        if (!this.activitiesByNode[exporterKey]) {
                            this.activitiesByNode[exporterKey] = {};
                        }
                        this.activitiesByNode[exporterKey][nodeId] = eventData.activities;
                        this.dirtyActivityStatus.add(exporterKey);
                    } else {
                        this.pendingActivityStatus[exporterKey] = eventData.activities;
                    }
                    this.scheduleUiFlush();
                }
                if (this.visible) {
                    const trackEl = this.getDisplay(exporterKey);
                    if (trackEl) {
                        if (this.currentActivityCounts[exporterKey] === undefined) {
                            this.currentActivityCounts[exporterKey] = 0;
                            this.dirtyCurrentCounts.add(exporterKey);
                            this.scheduleUiFlush();
                        }
                        this.launchBullet(trackEl, eventData, () => {
                            this.currentActivityCounts[exporterKey]++;
                            this.dirtyCurrentCounts.add(exporterKey);
                            this.scheduleUiFlush();
                        }, (delta = 1) => {
                            const curr = this.currentActivityCounts[exporterKey] || 0;
                            this.currentActivityCounts[exporterKey] = curr > delta ? (curr - delta) : 0;
                            this.dirtyCurrentCounts.add(exporterKey);
                            this.scheduleUiFlush();
                        }, exporterKey);
                    }
                } else {
                    if (this.currentActivityCounts[exporterKey]) {
                        this.currentActivityCounts[exporterKey] = 0;
                    }
                    this.dirtyCurrentCounts.add(exporterKey);
                    this.scheduleUiFlush();
                }
                if (eventData.sessionId) {
                    this.updateActivityCount(
                        nodeId,
                        appId + ":" + exporterType + ":session",
                        eventData.sessionId,
                        eventData.activityCount || 0);
                } else if (eventData.clientKey) {
                    this.updateStatelessActivity(
                        nodeId,
                        appId + ":" + exporterType + ":session",
                        eventData);
                }
                break;
            case "session":
                if (this.isGroupView && nodeId) {
                    if (!this.sessionStatsByNode[exporterKey]) {
                        this.sessionStatsByNode[exporterKey] = {};
                    }
                    this.sessionStatsByNode[exporterKey][nodeId] = eventData;
                    const aggregatedEventData = this.aggregateSessionStats(exporterKey, eventData);
                    this.printSessionEventData(nodeId, exporterKey, aggregatedEventData);
                } else {
                    this.printSessionEventData(nodeId, exporterKey, eventData);
                }
                break;
        }
    }

    scheduleUiFlush() {
        if (this.uiFlushFrameId !== null) return;
        const schedule = (typeof requestAnimationFrame === "function")
            ? requestAnimationFrame
            : (fn) => setTimeout(fn, 16);
        this.uiFlushFrameId = schedule(() => {
            this.uiFlushFrameId = null;
            this.flushUiUpdates();
        });
    }

    flushUiUpdates() {
        if (this.dirtyActivityStatus.size > 0) {
            for (const key of this.dirtyActivityStatus) {
                this.printActivityStatus(key, this.aggregateActivities(key));
            }
            this.dirtyActivityStatus.clear();
        }
        for (const key in this.pendingActivityStatus) {
            const activities = this.pendingActivityStatus[key];
            delete this.pendingActivityStatus[key];
            if (activities) {
                this.printActivityStatus(key, activities);
            }
        }
        if (this.dirtyCurrentCounts.size > 0) {
            this.dirtyCurrentCounts.forEach((key) => {
                const count = this.visible ? (this.currentActivityCounts[key] || 0) : 0;
                this.printCurrentActivityCount(key, count);
            });
            this.dirtyCurrentCounts.clear();
        }
        if (this.pendingBlinkIndicators.size > 0) {
            const now = Date.now();
            for (const el of this.pendingBlinkIndicators) {
                if (!el.classList.contains("on")) {
                    this.indicatorLastBlinkAt.set(el, now);
                    el.classList.add("blink", "on");
                    const prevTimer = this.indicatorBlinkTimers.get(el);
                    if (prevTimer) clearTimeout(prevTimer);
                    const timer = setTimeout(() => {
                        this.indicatorBlinkTimers.delete(el);
                        el.classList.remove("blink", "on");
                    }, 500);
                    this.indicatorBlinkTimers.set(el, timer);
                }
            }
            this.pendingBlinkIndicators.clear();
        }
        for (const state of this.activeSessionStates) {
            if (state.dirtyCountEntries.size > 0) {
                for (const entry of state.dirtyCountEntries) {
                    if (entry.li.parentNode === state.sessionsEl) {
                        const count = entry.activityCount || 0;
                        if (entry.displayedCount !== count) {
                            entry.displayedCount = count;
                            entry.countEl.textContent = String(count);
                            if (count > 1 && !entry.countEl.classList.contains("counting")) {
                                entry.countEl.classList.add("counting");
                            }
                        }
                    }
                }
                state.dirtyCountEntries.clear();
            }
        }
        if (this.dirtySqlTraces.size > 0) {
            for (const key of this.dirtySqlTraces) {
                this.renderSqlTraces(key);
            }
            this.dirtySqlTraces.clear();
        }
    }

    getSqlTraceState(exporterKey) {
        let state = this.sqlTracesByKey[exporterKey];
        if (!state) {
            state = {
                items: [],
                ids: new Set(),
                selectedId: null,
                dropped: 0,
                anonSeq: 0
            };
            this.sqlTracesByKey[exporterKey] = state;
        }
        return state;
    }

    processSqlTrace(nodeId, appId, exporterKey, traceData) {
        if (!traceData) return;
        const state = this.getSqlTraceState(exporterKey);
        const rawId = traceData.id ? String(traceData.id) : null;
        if (rawId && state.ids.has(rawId)) {
            return;
        }
        const traceId = rawId || ("anon-" + (++state.anonSeq));
        if (rawId) {
            state.ids.add(rawId);
        }
        state.items.unshift({
            id: traceId,
            rawId: rawId,
            nodeId: nodeId ? String(nodeId) : "",
            trace: traceData
        });
        if (state.items.length > this.maxSqlTraces) {
            const removed = state.items.splice(this.maxSqlTraces);
            for (let i = 0; i < removed.length; i++) {
                if (removed[i].rawId) {
                    state.ids.delete(removed[i].rawId);
                }
                if (state.selectedId === removed[i].id) {
                    state.selectedId = null;
                }
            }
        }
        if (!state.selectedId && state.items.length > 0) {
            state.selectedId = state.items[0].id;
        }
        if (typeof traceData.dropped === "number" && traceData.dropped > state.dropped) {
            state.dropped = traceData.dropped;
        }
        this.dirtySqlTraces.add(exporterKey);
        this.scheduleUiFlush();
    }

    clearSqlTraces(appId, eventId) {
        const exporterKey = appId + ":event:" + (eventId || "activity");
        const state = this.sqlTracesByKey[exporterKey];
        if (state) {
            state.items.length = 0;
            state.ids.clear();
            state.selectedId = null;
            state.dropped = 0;
        }
        this.renderSqlTraces(exporterKey);
    }

    selectSqlTrace(appId, eventId, traceId) {
        if (!traceId) return false;
        const exporterKey = appId + ":event:" + (eventId || "activity");
        const state = this.getSqlTraceState(exporterKey);
        const targetId = String(traceId);
        if (!state.items.some(item => item.id === targetId)) {
            return false;
        }
        state.selectedId = targetId;
        const boxEl = this.sqlTraceDisplays[exporterKey];
        if (boxEl) {
            const items = boxEl.querySelectorAll(".sql-trace-item");
            for (let i = 0; i < items.length; i++) {
                const el = items[i];
                el.classList.toggle("selected", el.getAttribute("data-trace-id") === targetId);
            }
            this.renderSqlTraceDetail(boxEl, state);
        }
        return true;
    }

    formatSqlTraceTime(timestamp) {
        if (!timestamp) return "-";
        if (typeof dayjs === "function") {
            return dayjs(timestamp).format("HH:mm:ss.SSS");
        }
        const d = new Date(timestamp);
        return d.toTimeString().slice(0, 8);
    }

    formatSqlReasonLabel(reason) {
        switch (reason) {
            case "slow-activity": return "SLOW";
            case "slow-sql": return "SLOW SQL";
            case "pool-wait": return "POOL WAIT";
            case "n-plus-one": return "N+1";
            case "excessive-sql": return "MANY";
            case "sql-error": return "ERROR";
            case "capture-all": return "ALL";
            default: return String(reason || "").toUpperCase();
        }
    }

    formatSqlWithParams(sql, params) {
        if (!sql || !Array.isArray(params) || params.length === 0) {
            return sql || "";
        }
        let out = "";
        let paramIdx = 0;
        const len = sql.length;
        for (let i = 0; i < len; i++) {
            const ch = sql[i];
            if (ch === "'" || ch === '"') {
                const quote = ch;
                out += ch;
                i++;
                while (i < len) {
                    const qc = sql[i];
                    out += qc;
                    if (qc === "\\" && i + 1 < len) {
                        out += sql[i + 1];
                        i += 2;
                    } else if (qc === quote) {
                        if (i + 1 < len && sql[i + 1] === quote) {
                            out += quote;
                            i += 2;
                        } else {
                            break;
                        }
                    } else {
                        i++;
                    }
                }
                continue;
            }
            if (ch === "-" && i + 1 < len && sql[i + 1] === "-") {
                while (i < len && sql[i] !== "\n" && sql[i] !== "\r") {
                    out += sql[i++];
                }
                if (i < len) out += sql[i];
                continue;
            }
            if (ch === "/" && i + 1 < len && sql[i + 1] === "*") {
                out += "/*";
                i += 2;
                while (i < len) {
                    out += sql[i];
                    if (sql[i] === "*" && i + 1 < len && sql[i + 1] === "/") {
                        out += "/";
                        i++;
                        break;
                    }
                    i++;
                }
                continue;
            }
            if (ch === "?" && paramIdx < params.length) {
                out += String(params[paramIdx++]);
            } else {
                out += ch;
            }
        }
        return out;
    }

    formatSqlRequestLabel(trace) {
        const req = (trace && trace.request) || {};
        return [req.method, req.name || req.translet].filter(Boolean).join(" ") || "(activity)";
    }

    appendSqlReasonBadges(container, reasons) {
        if (!Array.isArray(reasons)) return;
        for (let r = 0; r < reasons.length; r++) {
            const reason = reasons[r];
            const badge = document.createElement("span");
            badge.className = "sql-reason-badge reason-" + String(reason).replace(/[^a-z0-9-]/gi, "");
            badge.textContent = this.formatSqlReasonLabel(reason);
            container.appendChild(badge);
        }
    }

    appendSqlStats(container, sql, elapsedTime) {
        const s = sql || {};
        const sqlCountEl = document.createElement("span");
        sqlCountEl.className = "sql-trace-stat";
        sqlCountEl.textContent = (s.count || 0) + " SQL";
        container.appendChild(sqlCountEl);

        if (s.timeMs !== undefined && s.timeMs !== null) {
            const dbTimeEl = document.createElement("span");
            dbTimeEl.className = "sql-trace-stat";
            dbTimeEl.textContent = "DB " + s.timeMs + "ms";
            container.appendChild(dbTimeEl);
        }
        if (s.poolWaitMs > 0) {
            const waitEl = document.createElement("span");
            waitEl.className = "sql-trace-stat is-warn";
            waitEl.textContent = "wait " + s.poolWaitMs + "ms";
            container.appendChild(waitEl);
        }

        const totalTimeEl = document.createElement("span");
        totalTimeEl.className = "sql-trace-total";
        totalTimeEl.textContent = (elapsedTime !== undefined && elapsedTime !== null ? elapsedTime : 0) + "ms";
        container.appendChild(totalTimeEl);
    }

    renderSqlTraces(exporterKey) {
        const boxEl = this.sqlTraceDisplays[exporterKey];
        if (!boxEl) return;
        const state = this.getSqlTraceState(exporterKey);

        const countEl = boxEl.querySelector(".sql-trace-count");
        if (countEl) {
            countEl.textContent = String(state.items.length);
        }
        const droppedEl = boxEl.querySelector(".sql-trace-dropped");
        if (droppedEl) {
            if (state.dropped > 0) {
                droppedEl.textContent = state.dropped + " dropped";
                droppedEl.style.display = "";
            } else {
                droppedEl.textContent = "";
                droppedEl.style.display = "none";
            }
        }

        const emptyEl = boxEl.querySelector(".sql-traces-empty");
        const listEl = boxEl.querySelector(".sql-traces-list");
        if (!listEl) return;

        if (state.items.length === 0) {
            state.selectedId = null;
            listEl.textContent = "";
            if (emptyEl) emptyEl.style.display = "";
            this.renderSqlTraceDetail(boxEl, state);
            return;
        }
        if (emptyEl) emptyEl.style.display = "none";

        if (!state.selectedId || !state.items.some(item => item.id === state.selectedId)) {
            state.selectedId = state.items[0].id;
        }

        const frag = document.createDocumentFragment();
        for (let i = 0; i < state.items.length; i++) {
            const entry = state.items[i];
            const t = entry.trace || {};

            const itemEl = document.createElement("div");
            itemEl.className = "sql-trace-item";
            itemEl.setAttribute("data-trace-id", entry.id);
            if (entry.id === state.selectedId) {
                itemEl.classList.add("selected");
            }

            const summaryEl = document.createElement("div");
            summaryEl.className = "sql-trace-summary";

            const leftEl = document.createElement("div");
            leftEl.className = "sql-trace-left";

            const timeEl = document.createElement("span");
            timeEl.className = "sql-trace-time";
            timeEl.textContent = this.formatSqlTraceTime(t.timestamp);
            leftEl.appendChild(timeEl);

            if (this.isGroupView && entry.nodeId) {
                const nodeBadge = document.createElement("span");
                nodeBadge.className = "node-badge";
                nodeBadge.textContent = entry.nodeId;
                leftEl.appendChild(nodeBadge);
            }

            const reqEl = document.createElement("span");
            reqEl.className = "sql-trace-request";
            const reqLabel = this.formatSqlRequestLabel(t);
            reqEl.textContent = reqLabel;
            reqEl.title = reqLabel;
            leftEl.appendChild(reqEl);

            this.appendSqlReasonBadges(leftEl, t.reasons);

            const rightEl = document.createElement("div");
            rightEl.className = "sql-trace-right";
            this.appendSqlStats(rightEl, t.sql, t.elapsedTime);

            summaryEl.appendChild(leftEl);
            summaryEl.appendChild(rightEl);
            itemEl.appendChild(summaryEl);
            frag.appendChild(itemEl);
        }

        listEl.textContent = "";
        listEl.appendChild(frag);
        this.renderSqlTraceDetail(boxEl, state);
    }

    renderSqlTraceDetail(boxEl, state) {
        const detailEmptyEl = boxEl.querySelector(".sql-traces-detail-empty");
        const detailContentEl = boxEl.querySelector(".sql-traces-detail-content");
        if (!detailContentEl) return;

        const entry = state.selectedId
            ? state.items.find(item => item.id === state.selectedId)
            : null;
        if (!entry) {
            detailContentEl.textContent = "";
            detailContentEl.style.display = "none";
            if (detailEmptyEl) detailEmptyEl.style.display = "";
            return;
        }
        if (detailEmptyEl) detailEmptyEl.style.display = "none";
        detailContentEl.style.display = "";

        const t = entry.trace || {};
        const sql = t.sql || {};
        const statements = Array.isArray(t.statements) ? t.statements : [];
        const totalSqlMs = (sql.timeMs && sql.timeMs > 0) ? sql.timeMs : 0;

        const frag = document.createDocumentFragment();

        const headerLines = [];
        const addMetaRow = (label, value, title) => {
            const row = document.createElement("div");
            row.className = "sql-detail-meta-row";
            const labelEl = document.createElement("span");
            labelEl.className = "sql-detail-label";
            labelEl.textContent = label;
            const valEl = document.createElement("span");
            valEl.className = "sql-detail-value";
            valEl.textContent = value;
            row.appendChild(labelEl);
            row.appendChild(valEl);
            row.title = title;
            headerLines.push(row);
            return row;
        };

        const req = t.request || {};
        if (req.name) {
            const reqText = [req.method, req.name].filter(Boolean).join(" ");
            addMetaRow("request", reqText, "Request: " + reqText);
            if (req.translet && req.translet !== req.name) {
                addMetaRow("translet", req.translet, "Translet: " + req.translet);
            }
        } else if (req.translet) {
            addMetaRow("translet", req.translet, "Translet: " + req.translet);
        }
        if (t.username) {
            addMetaRow("user", t.username, "User: " + t.username);
        }

        const statsEl = document.createElement("div");
        statsEl.className = "sql-trace-detail-stats";

        const typeCounts = [];
        if (sql.select > 0) typeCounts.push("SELECT " + sql.select);
        if (sql.insert > 0) typeCounts.push("INSERT " + sql.insert);
        if (sql.update > 0) typeCounts.push("UPDATE " + sql.update);
        if (sql.delete > 0) typeCounts.push("DELETE " + sql.delete);
        if (sql.other > 0) typeCounts.push("OTHER " + sql.other);
        for (let i = 0; i < typeCounts.length; i++) {
            const item = document.createElement("span");
            item.className = "sql-detail-stat";
            item.textContent = typeCounts[i];
            statsEl.appendChild(item);
        }

        if (sql.maxMs !== undefined && sql.maxMs !== null) {
            const maxEl = document.createElement("span");
            maxEl.className = "sql-detail-stat";
            maxEl.textContent = "max " + sql.maxMs + "ms";
            statsEl.appendChild(maxEl);
        }
        if (sql.slow > 0) {
            const slowEl = document.createElement("span");
            slowEl.className = "sql-detail-stat is-warn";
            slowEl.textContent = "slow " + sql.slow;
            statsEl.appendChild(slowEl);
        }
        if (sql.failed > 0) {
            const failEl = document.createElement("span");
            failEl.className = "sql-detail-stat is-error";
            failEl.textContent = "failed " + sql.failed;
            statsEl.appendChild(failEl);
        }

        if (t.thread || statsEl.childNodes.length > 0) {
            let metaRow;
            if (t.thread) {
                metaRow = addMetaRow("thread", t.thread, "Thread: " + t.thread);
            } else {
                metaRow = document.createElement("div");
                metaRow.className = "sql-detail-meta-row";
                headerLines.push(metaRow);
            }
            if (statsEl.childNodes.length > 0) {
                metaRow.appendChild(statsEl);
            }
        }

        if (headerLines.length > 0) {
            const headerEl = document.createElement("div");
            headerEl.className = "sql-trace-detail-header";
            for (let i = 0; i < headerLines.length; i++) {
                headerEl.appendChild(headerLines[i]);
            }
            frag.appendChild(headerEl);
        }

        const bodyEl = document.createElement("div");
        bodyEl.className = "sql-trace-detail";

        if (sql.connectionError) {
            const connErrEl = document.createElement("div");
            connErrEl.className = "sql-connection-error";
            const errBadge = document.createElement("span");
            errBadge.className = "sql-error-badge";
            errBadge.textContent = "CONN ERROR";
            connErrEl.appendChild(errBadge);
            const errMsg = document.createElement("span");
            errMsg.className = "sql-error-message";
            errMsg.textContent = sql.connectionError;
            connErrEl.appendChild(errMsg);
            bodyEl.appendChild(connErrEl);
        }

        if (statements.length > 0 || (t.others && t.others.count > 0)) {
            const table = document.createElement("table");
            table.className = "sql-statements-table";
            const thead = document.createElement("thead");
            const headRow = document.createElement("tr");
            ["Type", "Count", "Time / Max", "Statement"].forEach((title, idx) => {
                const th = document.createElement("th");
                if (idx === 1 || idx === 2) th.className = "text-end";
                th.textContent = title;
                headRow.appendChild(th);
            });
            thead.appendChild(headRow);
            table.appendChild(thead);

            const tbody = document.createElement("tbody");
            for (let s = 0; s < statements.length; s++) {
                const st = statements[s];
                const metaTr = document.createElement("tr");
                metaTr.className = "sql-meta-row" + (st.failed > 0 ? " has-error" : "");

                const tdType = document.createElement("td");
                const typeSpan = document.createElement("span");
                typeSpan.className = "sql-type-badge type-" + String(st.type || "other");
                typeSpan.textContent = String(st.type || "other").toUpperCase();
                tdType.appendChild(typeSpan);
                metaTr.appendChild(tdType);

                const tdCount = document.createElement("td");
                tdCount.className = "text-end";
                tdCount.textContent = st.batchSize ? (st.count + " (batch " + st.batchSize + ")") : String(st.count || 0);
                metaTr.appendChild(tdCount);

                const tdTime = document.createElement("td");
                tdTime.className = "text-end";
                if (st.totalMs !== undefined && st.totalMs !== null) {
                    const timeText = document.createElement("div");
                    timeText.textContent = st.totalMs + "ms / " + (st.maxMs || 0) + "ms";
                    tdTime.appendChild(timeText);
                    if (totalSqlMs > 0) {
                        const pct = Math.min(100, Math.round((st.totalMs / totalSqlMs) * 100));
                        const bar = document.createElement("div");
                        bar.className = "sql-ratio-bar";
                        const fill = document.createElement("div");
                        fill.className = "sql-ratio-fill";
                        fill.style.width = pct + "%";
                        bar.appendChild(fill);
                        tdTime.appendChild(bar);
                    }
                } else {
                    tdTime.textContent = "-";
                }
                metaTr.appendChild(tdTime);

                const tdStatementId = document.createElement("td");
                tdStatementId.className = "sql-statement-id-cell";
                if (st.statementId) {
                    const idEl = document.createElement("div");
                    idEl.className = "sql-statement-id";
                    idEl.textContent = st.statementId;
                    idEl.title = st.statementId;
                    tdStatementId.appendChild(idEl);
                }
                metaTr.appendChild(tdStatementId);
                tbody.appendChild(metaTr);

                const detailTr = document.createElement("tr");
                detailTr.className = "sql-detail-row" + (st.failed > 0 ? " has-error" : "");

                const tdSql = document.createElement("td");
                tdSql.colSpan = 4;
                tdSql.className = "sql-cell";
                const sqlWrap = document.createElement("div");
                sqlWrap.className = "sql-text-wrap";

                const codeEl = document.createElement("code");
                codeEl.className = "sql-text";
                codeEl.textContent = st.sql || "(no sql text)";
                codeEl.title = "Click to expand/collapse SQL";
                sqlWrap.appendChild(codeEl);

                if (st.sql) {
                    const copyBtn = document.createElement("button");
                    copyBtn.type = "button";
                    copyBtn.className = "btn btn-copy-sql bi bi-clipboard";
                    copyBtn.title = "Copy SQL";
                    sqlWrap.appendChild(copyBtn);
                }
                tdSql.appendChild(sqlWrap);

                if (Array.isArray(st.params) && st.params.length > 0) {
                    const paramsBlock = document.createElement("div");
                    paramsBlock.className = "sql-params-block";
                    for (let p = 0; p < st.params.length; p++) {
                        const paramSet = st.params[p];
                        if (!Array.isArray(paramSet) || paramSet.length === 0) continue;
                        const rowEl = document.createElement("div");
                        rowEl.className = "sql-params-sample";
                        const badgeEl = document.createElement("span");
                        badgeEl.className = "sql-params-badge";
                        badgeEl.textContent = (st.params.length > 1 ? ("#" + (p + 1) + " PARAMS") : "PARAMS");
                        rowEl.appendChild(badgeEl);
                        const valsEl = document.createElement("code");
                        valsEl.className = "sql-params-values";
                        valsEl.textContent = paramSet.join(", ");
                        rowEl.appendChild(valsEl);
                        if (st.sql) {
                            const copyRunnableBtn = document.createElement("button");
                            copyRunnableBtn.type = "button";
                            copyRunnableBtn.className = "btn btn-copy-runnable-sql bi bi-clipboard";
                            copyRunnableBtn.title = "Copy runnable SQL with parameters";
                            copyRunnableBtn.dataset.runnableSql = this.formatSqlWithParams(st.sql, paramSet);
                            rowEl.appendChild(copyRunnableBtn);
                        }
                        paramsBlock.appendChild(rowEl);
                    }
                    if (paramsBlock.childNodes.length > 0) {
                        tdSql.appendChild(paramsBlock);
                    }
                }
                if (st.failed > 0 || st.error) {
                    const errEl = document.createElement("div");
                    errEl.className = "sql-statement-error";
                    const errBadge = document.createElement("span");
                    errBadge.className = "sql-error-badge";
                    errBadge.textContent = (st.failed > 1 ? "ERROR \u00d7" + st.failed : "ERROR");
                    errEl.appendChild(errBadge);
                    if (st.error) {
                        const errMsg = document.createElement("span");
                        errMsg.className = "sql-error-message";
                        errMsg.textContent = st.error;
                        errEl.appendChild(errMsg);
                    }
                    tdSql.appendChild(errEl);
                }
                detailTr.appendChild(tdSql);
                tbody.appendChild(detailTr);
            }

            if (t.others && t.others.count > 0) {
                const tr = document.createElement("tr");
                tr.className = "sql-others-row";
                const tdType = document.createElement("td");
                tdType.textContent = "OTHER";
                const tdCount = document.createElement("td");
                tdCount.className = "text-end";
                tdCount.textContent = String(t.others.count);
                const tdTime = document.createElement("td");
                tdTime.className = "text-end";
                tdTime.textContent = (t.others.totalMs || 0) + "ms";
                const tdDesc = document.createElement("td");
                tdDesc.className = "text-muted fst-italic";
                tdDesc.textContent = "Truncated or grouped overflow statements";
                tr.appendChild(tdType);
                tr.appendChild(tdCount);
                tr.appendChild(tdTime);
                tr.appendChild(tdDesc);
                tbody.appendChild(tr);
            }

            table.appendChild(tbody);
            bodyEl.appendChild(table);
        } else {
            const emptyStmtEl = document.createElement("div");
            emptyStmtEl.className = "sql-traces-detail-empty";
            emptyStmtEl.textContent = "No SQL statements recorded.";
            bodyEl.appendChild(emptyStmtEl);
        }

        frag.appendChild(bodyEl);
        detailContentEl.textContent = "";
        detailContentEl.appendChild(frag);
    }

    enqueueOverflowArrival(key, delay, onArriving) {
        if (!onArriving) return;
        const bucketTime = Math.ceil((Date.now() + delay) / 100) * 100;
        let bucketMap = this.pendingOverflowArrivals[key];
        if (!bucketMap) {
            bucketMap = new Map();
            this.pendingOverflowArrivals[key] = bucketMap;
        }
        const existing = bucketMap.get(bucketTime);
        if (existing) {
            existing.count++;
        } else {
            bucketMap.set(bucketTime, { count: 1, callback: onArriving });
        }
        if (!this.overflowArrivalTimer) {
            this.overflowArrivalTimer = setInterval(() => {
                this.flushOverflowArrivals();
            }, 100);
        }
    }

    flushOverflowArrivals() {
        const now = Date.now();
        let hasRemaining = false;
        for (const key in this.pendingOverflowArrivals) {
            const bucketMap = this.pendingOverflowArrivals[key];
            if (!bucketMap || bucketMap.size === 0) {
                delete this.pendingOverflowArrivals[key];
                continue;
            }
            for (const [bucketTime, entry] of bucketMap.entries()) {
                if (now >= bucketTime) {
                    bucketMap.delete(bucketTime);
                    entry.callback(entry.count);
                }
            }
            if (bucketMap.size === 0) {
                delete this.pendingOverflowArrivals[key];
            } else {
                hasRemaining = true;
            }
        }
        if (!hasRemaining && this.overflowArrivalTimer) {
            clearInterval(this.overflowArrivalTimer);
            this.overflowArrivalTimer = null;
        }
    }

    launchBullet(trackEl, eventData, onLeaving, onArriving, exporterKey = null) {
        if (eventData.elapsedTime === undefined || eventData.elapsedTime === null) return;

        // Skip visualization and counting if tab is hidden
        if (document.hidden) return;

        // Find the painter associated with this track-box
        let painterKey = exporterKey;
        let painter = painterKey ? this.painters[painterKey] : null;
        if (!painter) {
            const targetEl = this.unwrapElement(trackEl);
            for (let key in this.displays) {
                if (this.displays[key] === targetEl) {
                    painterKey = key;
                    painter = this.painters[key];
                    break;
                }
            }
        }

        if (!painter) return;

        if (onLeaving) onLeaving();

        if (this.activeBulletCount < this.maxBullets) {
            this.activeBulletCount++;
            painter.addBullet(eventData, () => {
                if (this.activeBulletCount > 0) {
                    this.activeBulletCount--;
                }
                if (onArriving) onArriving(1);
            });
        } else {
            // Coalesce count updates into 100ms buckets instead of spawning per-event timers
            const delay = Math.max(eventData.elapsedTime || 0, 0) + 900;
            this.enqueueOverflowArrival(painterKey || "__default__", delay, onArriving);
        }
    }

    clearBullets() {
        for (let key in this.painters) {
            this.painters[key].clear();
        }
        this.activeBulletCount = 0;
        this.pendingOverflowArrivals = {};
        if (this.overflowArrivalTimer) {
            clearInterval(this.overflowArrivalTimer);
            this.overflowArrivalTimer = null;
        }
        for (const key in this.currentActivityCounts) {
            this.currentActivityCounts[key] = 0;
        }
        for (const key in this.indicators) {
            if (key.includes(":event:activity")) {
                this.dirtyCurrentCounts.add(key);
            }
        }
        this.scheduleUiFlush();
    }

    indicate(nodeId, appId, exporterType, exporterName) {
        const now = Date.now();
        this.blink(this.getIndicator("group:event:"), now);
        this.blink(this.getIndicator("node:event:" + nodeId), now);
        if (this.visible) {
            this.blink(this.getIndicator("app:event:" + appId), now);
            if (exporterType === "log") {
                this.blink(this.getIndicator(appId + ":log:" + exporterName), now);
            }
        }
    }

    blink(indicatorEl, now = Date.now()) {
        const el = this.unwrapElement(indicatorEl);
        if (!el) return;
        const lastBlink = this.indicatorLastBlinkAt.get(el) || 0;
        if (now - lastBlink < 500) {
            return;
        }
        this.pendingBlinkIndicators.add(el);
        this.scheduleUiFlush();
    }

    aggregateActivities(exporterKey) {
        let interim = 0, errors = 0, total = 0;
        const actMap = this.activitiesByNode[exporterKey];
        if (actMap) {
            for (let nid in actMap) {
                const act = actMap[nid];
                if (act) {
                    interim += (act.interim || 0);
                    errors += (act.errors || 0);
                    total += (act.total || 0);
                }
            }
        }
        return { interim, errors, total };
    }

    getActivityStatusDom(exporterKey) {
        const root = this.getIndicator(exporterKey);
        if (!root) return null;
        let cache = this.activityStatusDomCache[exporterKey];
        if (!cache || cache.root !== root) {
            const interimEl = root.querySelector(":scope > .interim");
            const cumulativeEl = root.querySelector(":scope > .cumulative");
            const currentEl = root.querySelector(":scope > .current");
            cache = {
                root,
                separatorEl: interimEl ? interimEl.querySelector(":scope > .separator") : null,
                interimTotalEl: interimEl ? interimEl.querySelector(":scope > .total") : null,
                errorsEl: interimEl ? interimEl.querySelector(":scope > .errors") : null,
                cumulativeTotalEl: cumulativeEl ? cumulativeEl.querySelector(":scope > .total") : null,
                currentTotalEl: currentEl ? currentEl.querySelector(":scope > .total") : null,
                lastSeparator: null,
                lastInterimTotal: null,
                lastErrors: null,
                lastCumulativeTotal: null,
                lastCurrentTotal: null
            };
            this.activityStatusDomCache[exporterKey] = cache;
        }
        return cache;
    }

    printActivityStatus(exporterKey, activities) {
        const dom = this.getActivityStatusDom(exporterKey);
        if (!dom) return;
        const separator = (activities.errors > 0 ? " / " : (activities.interim > 0 ? "+" : "-"));
        const interimText = activities.interim > 0 ? String(activities.interim) : "";
        const errorsText = activities.errors > 0 ? String(activities.errors) : "";
        const totalText = String(activities.total);
        if (dom.separatorEl && dom.lastSeparator !== separator) {
            dom.lastSeparator = separator;
            dom.separatorEl.textContent = separator;
        }
        if (dom.interimTotalEl && dom.lastInterimTotal !== interimText) {
            dom.lastInterimTotal = interimText;
            dom.interimTotalEl.textContent = interimText;
        }
        if (dom.errorsEl && dom.lastErrors !== errorsText) {
            dom.lastErrors = errorsText;
            dom.errorsEl.textContent = errorsText;
        }
        if (dom.cumulativeTotalEl && dom.lastCumulativeTotal !== totalText) {
            dom.lastCumulativeTotal = totalText;
            dom.cumulativeTotalEl.textContent = totalText;
        }
    }

    resetInterimActivityStatus(exporterKey) {
        delete this.pendingActivityStatus[exporterKey];
        this.dirtyActivityStatus.delete(exporterKey);
        const dom = this.getActivityStatusDom(exporterKey);
        if (!dom) return;
        if (dom.separatorEl) {
            dom.lastSeparator = "";
            dom.separatorEl.textContent = "";
        }
        if (dom.interimTotalEl) {
            dom.lastInterimTotal = "0";
            dom.interimTotalEl.textContent = "0";
        }
        if (dom.errorsEl) {
            dom.lastErrors = "";
            dom.errorsEl.textContent = "";
        }
    }

    resetInterimTimer(exporterKey) {
        if (!this.sampleInterval) return;
        const activityStatusEl = this.getIndicator(exporterKey);
        if (!activityStatusEl) return;

        const barEl = activityStatusEl.querySelector(":scope > .sampling-timer-bar");
        const statusEl = activityStatusEl.querySelector(":scope > .sampling-timer-status");
        if (!barEl) return;

        let state = this.samplingTimerStateByElement.get(barEl);
        if (!state) {
            state = { lastReset: 0, timer: null, anim: null };
            this.samplingTimerStateByElement.set(barEl, state);
        }

        const now = Date.now();
        if (now - state.lastReset < 1000) {
            return;
        }
        state.lastReset = now;

        if (state.timer) {
            clearInterval(state.timer);
            state.timer = null;
        }
        if (state.anim) {
            state.anim.cancel();
            state.anim = null;
        }

        const nowDate = new Date();
        let second = (nowDate.getMinutes() * 60 + nowDate.getSeconds()) % this.sampleInterval;
        const targetPercent = ((second++ / this.sampleInterval) * 100).toFixed(2) + "%";

        if (typeof barEl.animate === "function") {
            const startHeight = barEl.style.height || getComputedStyle(barEl).height || "0%";
            state.anim = barEl.animate(
                [
                    { height: startHeight, offset: 0 },
                    { height: "0%", offset: 0.6 },
                    { height: targetPercent, offset: 1 }
                ],
                { duration: 1000, easing: "ease-out" }
            );
            state.anim.onfinish = () => {
                barEl.style.height = targetPercent;
                state.anim = null;
            };
        } else {
            barEl.style.height = targetPercent;
        }

        if (statusEl) {
            statusEl.textContent = second + "/" + this.sampleInterval;
        }

        state.timer = setInterval(() => {
            if (!this.enable) {
                clearInterval(state.timer);
                state.timer = null;
                return;
            }
            const percent = (second++ / this.sampleInterval) * 100;
            barEl.style.height = percent.toFixed(2) + "%";
            if (statusEl) {
                statusEl.textContent = second + "/" + this.sampleInterval;
            }
            if (second > this.sampleInterval) {
                second = 0;
            } else if (second % 10 === 0) {
                const d = new Date();
                second = (d.getMinutes() * 60 + d.getSeconds()) % this.sampleInterval;
            }
        }, 1000);
    }

    resetAllInterimTimers() {
        for (let key in this.indicators) {
            const indicatorEl = this.getIndicator(key);
            if (indicatorEl && indicatorEl.classList.contains("activity-status")) {
                this.resetInterimTimer(key);
            }
        }
    }

    printCurrentActivityCount(exporterKey, count) {
        const dom = this.getActivityStatusDom(exporterKey);
        if (dom && dom.currentTotalEl) {
            const countText = String(count);
            if (dom.lastCurrentTotal !== countText) {
                dom.lastCurrentTotal = countText;
                dom.currentTotalEl.textContent = countText;
            }
        }
    }

    aggregateSessionStats(exporterKey, baseEventData = {}) {
        let numberOfCreated = 0;
        let numberOfExpired = 0;
        let numberOfActives = 0;
        let highestNumberOfActives = 0;
        let numberOfRejected = 0;
        let minStartTime = null;

        const statsMap = this.sessionStatsByNode[exporterKey];
        if (statsMap) {
            for (let nid in statsMap) {
                const s = statsMap[nid];
                if (s) {
                    numberOfCreated += (s.numberOfCreated || 0);
                    numberOfExpired += (s.numberOfExpired || 0);
                    numberOfActives += (s.numberOfActives || 0);
                    highestNumberOfActives += (s.highestNumberOfActives || 0);
                    numberOfRejected += (s.numberOfRejected || 0);
                    if (s.startTime) {
                        if (!minStartTime || s.startTime < minStartTime) {
                            minStartTime = s.startTime;
                        }
                    }
                }
            }
        }

        return {
            ...baseEventData,
            numberOfCreated,
            numberOfExpired,
            numberOfActives,
            highestNumberOfActives,
            numberOfRejected,
            startTime: minStartTime
        };
    }

    getSessionDisplayState(displayEl) {
        const el = this.unwrapElement(displayEl);
        if (!el) return null;
        const boxEl = el.classList.contains("session-box") ? el : el.closest(".session-box");
        if (!boxEl) return null;
        let state = this.sessionStateByElement.get(boxEl);
        if (!state) {
            const sessionsEl = boxEl.querySelector("ul.sessions");
            const statsEl = boxEl.querySelector(".session-stats");
            const uptimeEl = boxEl.querySelector(".uptime");
            state = {
                displayEl: boxEl,
                boxEl,
                sessionsEl,
                appId: boxEl.dataset.appId || boxEl.getAttribute("data-app-id"),
                eventId: boxEl.dataset.eventId || boxEl.getAttribute("data-event-id"),
                stats: statsEl ? {
                    numberOfUsersEl: statsEl.querySelector(".numberOfUsers"),
                    numberOfCreatedEl: statsEl.querySelector(".numberOfCreated"),
                    numberOfExpiredEl: statsEl.querySelector(".numberOfExpired"),
                    numberOfActivesEl: statsEl.querySelector(".numberOfActives"),
                    highestNumberOfActivesEls: statsEl.querySelectorAll(".highestNumberOfActives"),
                    numberOfRejectedEl: statsEl.querySelector(".numberOfRejected"),
                    peakBarFillEl: statsEl.querySelector(".peak-bar-fill"),
                    peakRatioEl: statsEl.querySelector(".peak-ratio"),
                    rejectedItemEl: statsEl.querySelector(".rejected-item")
                } : null,
                uptimeEl,
                filterEl: boxEl.querySelector(".session-node-filter"),
                entries: new Map(),
                tempResidentByIpKey: new Map(),
                tempResidentEntries: new Set(),
                inactiveEntries: new Set(),
                dirtyCountEntries: new Set(),
                lastStats: {},
                lastActiveUsersCount: null,
                lastNodeVisibilityKey: null
            };
            this.sessionStateByElement.set(boxEl, state);
            this.activeSessionStates.add(state);
        } else if (state.sessionsEl && state.sessionsEl.children.length === 0 && state.entries.size > 0) {
            state.entries.clear();
            state.tempResidentByIpKey.clear();
            state.tempResidentEntries.clear();
            state.inactiveEntries.clear();
            state.dirtyCountEntries.clear();
        }
        return state;
    }

    getSessionLookupKey(nodeId, sessionId) {
        return (this.isGroupView && nodeId) ? (nodeId + "\0" + sessionId) : String(sessionId);
    }

    getSessionEntry(state, nodeId, sessionId) {
        const key = this.getSessionLookupKey(nodeId, sessionId);
        const entry = state.entries.get(key);
        if (!entry) return null;
        if (entry.li.parentNode !== state.sessionsEl) {
            this.unlinkSessionEntry(state, key, entry);
            return null;
        }
        return entry;
    }

    unlinkSessionEntry(state, key, entry) {
        state.entries.delete(key);
        state.tempResidentEntries.delete(entry);
        state.inactiveEntries.delete(entry);
        state.dirtyCountEntries.delete(entry);
        if (entry.tempResident && entry.ipKey) {
            const set = state.tempResidentByIpKey.get(entry.ipKey);
            if (set) {
                set.delete(entry);
                if (set.size === 0) {
                    state.tempResidentByIpKey.delete(entry.ipKey);
                }
            }
        }
    }

    removeSessionEntry(state, entry) {
        this.unlinkSessionEntry(state, entry.key, entry);
        if (entry.li && entry.li.parentNode) {
            entry.li.parentNode.removeChild(entry.li);
        }
    }

    ensureSessionCapacity(state, isTempResident) {
        if (state.entries.size < this.maxSessionCards) return true;
        let victim = null;
        if (isTempResident) {
            if (state.tempResidentEntries.size === 0) {
                return false;
            }
            victim = state.tempResidentEntries.values().next().value;
        } else {
            if (state.tempResidentEntries.size > 0) {
                victim = state.tempResidentEntries.values().next().value;
            } else if (state.inactiveEntries.size > 0) {
                victim = state.inactiveEntries.values().next().value;
            } else {
                victim = state.entries.values().next().value;
            }
        }
        if (victim) {
            this.removeSessionEntry(state, victim);
        }
        return state.entries.size < this.maxSessionCards;
    }

    ensureSessionSweepTimer() {
        if (this.sessionSweepTimer) return;
        this.sessionSweepTimer = setInterval(() => {
            this.sweepExpiredSessions();
        }, 1000);
    }

    sweepExpiredSessions() {
        const now = Date.now();
        let hasPendingExpirations = false;
        for (const state of this.activeSessionStates) {
            if (state.entries.size === 0) continue;
            let removedAny = false;
            const toRemove = [];
            for (const entry of state.entries.values()) {
                if (entry.expiresAt > 0) {
                    if (now >= entry.expiresAt) {
                        toRemove.push(entry);
                    } else {
                        hasPendingExpirations = true;
                    }
                }
            }
            for (let i = 0; i < toRemove.length; i++) {
                this.removeSessionEntry(state, toRemove[i]);
                removedAny = true;
            }
            if (removedAny) {
                this.scheduleSessionMetaUpdate(state.displayEl);
            }
        }
        if (!hasPendingExpirations && this.sessionSweepTimer) {
            clearInterval(this.sessionSweepTimer);
            this.sessionSweepTimer = null;
        }
    }

    scheduleSessionMetaUpdate(displayEl) {
        const el = this.unwrapElement(displayEl);
        if (!el) return;
        this.pendingSessionMetaDisplays.add(el);
        if (this.sessionMetaFlushFrameId !== null) return;
        const schedule = (typeof requestAnimationFrame === "function")
            ? requestAnimationFrame
            : (fn) => setTimeout(fn, 16);
        this.sessionMetaFlushFrameId = schedule(() => {
            this.sessionMetaFlushFrameId = null;
            const displays = Array.from(this.pendingSessionMetaDisplays);
            this.pendingSessionMetaDisplays.clear();
            for (let i = 0; i < displays.length; i++) {
                this.updateActiveUserCount(displays[i]);
                if (this.isGroupView) {
                    this.updateSessionNodeFilterButtons(displays[i]);
                }
            }
        });
    }

    printSessionEventData(nodeId, exporterKey, eventData) {
        const displayEl = this.getDisplay(exporterKey);
        if (!displayEl) return;
        const state = this.getSessionDisplayState(displayEl);
        if (!state) return;

        if (state.stats) {
            const s = state.stats;
            const last = state.lastStats;
            const usersText = String(eventData.numberOfUsers || 0);
            const createdText = String(eventData.numberOfCreated);
            const expiredText = String(eventData.numberOfExpired);
            const activesText = String(eventData.numberOfActives);
            const highestText = String(eventData.highestNumberOfActives);
            const rejectedText = String(eventData.numberOfRejected);

            if (s.numberOfUsersEl && last.numberOfUsers !== usersText) {
                last.numberOfUsers = usersText;
                s.numberOfUsersEl.textContent = usersText;
                state.lastActiveUsersCount = eventData.numberOfUsers || 0;
            }
            if (s.numberOfCreatedEl && last.numberOfCreated !== createdText) {
                last.numberOfCreated = createdText;
                s.numberOfCreatedEl.textContent = createdText;
            }
            if (s.numberOfExpiredEl && last.numberOfExpired !== expiredText) {
                last.numberOfExpired = expiredText;
                s.numberOfExpiredEl.textContent = expiredText;
            }
            if (s.numberOfActivesEl && last.numberOfActives !== activesText) {
                last.numberOfActives = activesText;
                s.numberOfActivesEl.textContent = activesText;
            }
            if (s.highestNumberOfActivesEls && s.highestNumberOfActivesEls.length > 0 && last.highestNumberOfActives !== highestText) {
                last.highestNumberOfActives = highestText;
                for (let i = 0; i < s.highestNumberOfActivesEls.length; i++) {
                    s.highestNumberOfActivesEls[i].textContent = highestText;
                }
            }
            if (s.numberOfRejectedEl && last.numberOfRejected !== rejectedText) {
                last.numberOfRejected = rejectedText;
                s.numberOfRejectedEl.textContent = rejectedText;
            }

            const actives = Number(eventData.numberOfActives) || 0;
            const highest = Number(eventData.highestNumberOfActives) || 0;
            const ratio = highest > 0 ? Math.min(100, Math.round((actives / highest) * 100)) : 0;
            const ratioText = ratio + "%";
            if (last.ratioText !== ratioText) {
                last.ratioText = ratioText;
                if (s.peakBarFillEl) s.peakBarFillEl.style.width = ratioText;
                if (s.peakRatioEl) s.peakRatioEl.textContent = ratioText;
            }
            const hasRejected = (Number(eventData.numberOfRejected) || 0) > 0;
            if (s.rejectedItemEl && last.hasRejected !== hasRejected) {
                last.hasRejected = hasRejected;
                s.rejectedItemEl.classList.toggle("has-rejected", hasRejected);
            }
        }

        if (eventData.startTime && state.uptimeEl) {
            state.uptimeEl.setAttribute("data-start-time", eventData.startTime);
            if (typeof this.onRenderUptime === "function") {
                this.onRenderUptime(state.uptimeEl, eventData.startTime);
            }
        }

        const sessionsEl = state.sessionsEl;
        const parsedCreated = eventData.createdSessions
            ? eventData.createdSessions.map(s => (typeof s === "string" ? JSON.parse(s) : s))
            : null;

        if (eventData.fullSync) {
            const newSidSet = new Set();
            if (parsedCreated) {
                for (let i = 0; i < parsedCreated.length; i++) {
                    newSidSet.add(parsedCreated[i].sessionId);
                }
            }
            const targetNodeId = nodeId ? String(nodeId) : null;
            const toRemove = [];
            for (const entry of state.entries.values()) {
                if ((!targetNodeId || !entry.nodeId || entry.nodeId === targetNodeId) && !newSidSet.has(entry.sessionId)) {
                    toRemove.push(entry);
                }
            }
            for (let i = 0; i < toRemove.length; i++) {
                this.removeSessionEntry(state, toRemove[i]);
            }
        }

        if (parsedCreated && parsedCreated.length > 0) {
            this.addSessionsBatch(sessionsEl, parsedCreated, nodeId, state);
        }

        if (eventData.destroyedSessions) {
            for (let i = 0; i < eventData.destroyedSessions.length; i++) {
                const entry = this.getSessionEntry(state, nodeId, eventData.destroyedSessions[i]);
                if (entry) {
                    this.removeSessionEntry(state, entry);
                }
            }
        }

        if (eventData.evictedSessions) {
            const now = Date.now();
            for (let i = 0; i < eventData.evictedSessions.length; i++) {
                const entry = this.getSessionEntry(state, nodeId, eventData.evictedSessions[i]);
                if (!entry) continue;
                if (entry.tempResident) {
                    this.removeSessionEntry(state, entry); // Temp resident session removed immediately upon eviction
                    continue;
                }
                entry.inactive = true;
                state.inactiveEntries.add(entry);
                entry.li.classList.add("inactive");
                const rawInterval = entry.inactiveInterval || 0;
                const inactiveMs = (rawInterval <= 0 ? this.tempResidentInactiveSecs : Math.min(rawInterval, this.tempResidentInactiveSecs)) * 1000;
                entry.expiresAt = now + inactiveMs;
                this.ensureSessionSweepTimer();
            }
        }

        if (eventData.residedSessions && eventData.residedSessions.length > 0) {
            const parsedResided = eventData.residedSessions.map(s => (typeof s === "string" ? JSON.parse(s) : s));
            this.addSessionsBatch(sessionsEl, parsedResided, nodeId, state);
        }

        if (eventData.changedSessions) {
            for (let oldSessionId in eventData.changedSessions) {
                const session = eventData.changedSessions[oldSessionId];
                this.changeSessionId(sessionsEl, oldSessionId, typeof session === "string" ? JSON.parse(session) : session, nodeId);
            }
        }

        this.scheduleSessionMetaUpdate(displayEl);
    }

    addSessionsBatch(sessionsEl, sessions, nodeId, state) {
        let sessionsToAdd = sessions;
        if (sessionsToAdd.length > this.maxSessionCards) {
            const regular = [];
            const temp = [];
            for (let i = 0; i < sessionsToAdd.length; i++) {
                if (sessionsToAdd[i].tempResident) {
                    temp.push(sessionsToAdd[i]);
                } else {
                    regular.push(sessionsToAdd[i]);
                }
            }
            if (regular.length >= this.maxSessionCards) {
                sessionsToAdd = regular.slice(0, this.maxSessionCards);
            } else {
                sessionsToAdd = regular.concat(temp.slice(0, this.maxSessionCards - regular.length));
            }
        }
        const insertBatches = {
            prependFrag: document.createDocumentFragment(),
            appendFrag: document.createDocumentFragment()
        };
        for (let i = 0; i < sessionsToAdd.length; i++) {
            this.addSession(sessionsEl, sessionsToAdd[i], nodeId, insertBatches, state);
        }
        if (state.sessionsEl) {
            if (insertBatches.prependFrag.childNodes.length > 0) {
                state.sessionsEl.prepend(insertBatches.prependFrag);
            }
            if (insertBatches.appendFrag.childNodes.length > 0) {
                state.sessionsEl.appendChild(insertBatches.appendFrag);
            }
        }
    }

    changeSessionId(sessionsEl, oldSessionId, session, nodeId) {
        const el = this.unwrapElement(sessionsEl);
        const sessionBox = el ? el.closest(".session-box") : null;
        const state = this.getSessionDisplayState(sessionBox);
        if (state) {
            const oldEntry = this.getSessionEntry(state, nodeId, oldSessionId);
            if (oldEntry) {
                this.removeSessionEntry(state, oldEntry);
            }
        } else if (el) {
            const nodeSelector = (this.isGroupView && nodeId) ? `[data-node-id="${CSS.escape(String(nodeId))}"]` : "";
            const items = el.querySelectorAll(`:scope > li[data-sid="${CSS.escape(String(oldSessionId))}"]${nodeSelector}`);
            for (let i = 0; i < items.length; i++) {
                items[i].remove();
            }
        }
        this.addSession(el, session, nodeId, null, state);
    }

    formatSessionDate(createAt) {
        if (!createAt) return "";
        const ts = typeof createAt === "number" ? createAt : Date.parse(createAt);
        if (!isNaN(ts)) {
            const minuteBucket = Math.floor(ts / 60000);
            let cached = this.formattedDateCache.get(minuteBucket);
            if (cached === undefined) {
                cached = dayjs.utc(ts).local().format("LLL");
                if (this.formattedDateCache.size > 1000) {
                    this.formattedDateCache.clear();
                }
                this.formattedDateCache.set(minuteBucket, cached);
            }
            return cached;
        }
        return dayjs.utc(createAt).local().format("LLL");
    }

    addSession(sessionsEl, session, nodeId, insertBatches = null, cachedState = null) {
        const el = this.unwrapElement(sessionsEl);
        const state = cachedState || (el ? this.getSessionDisplayState(el.closest(".session-box")) : null);
        if (!state || !state.sessionsEl) return;

        const existingEntry = this.getSessionEntry(state, nodeId, session.sessionId);
        if (existingEntry) {
            this.removeSessionEntry(state, existingEntry);
        }

        // If promoting a temp-resident session with matching IP, remove previous anonymous card
        if (!session.tempResident && session.ipAddress) {
            const ipKey = (this.isGroupView && nodeId ? nodeId + "\0" : "") + "i:" + session.ipAddress;
            const matchingEntries = state.tempResidentByIpKey.get(ipKey);
            if (matchingEntries && matchingEntries.size > 0) {
                const list = Array.from(matchingEntries);
                for (let i = 0; i < list.length; i++) {
                    this.removeSessionEntry(state, list[i]);
                }
            }
        }

        if (!this.ensureSessionCapacity(state, !!session.tempResident)) {
            return;
        }

        const li = document.createElement("li");
        li.setAttribute("data-sid", session.sessionId);
        if (session.inactiveInterval !== undefined && session.inactiveInterval !== null) {
            li.setAttribute("data-inactive-interval", String(session.inactiveInterval));
        }

        const countEl = document.createElement("div");
        countEl.className = "count";
        const initialCount = session.activityCount || 0;
        countEl.textContent = String(initialCount);
        if ((initialCount > 0 && !session.tempResident) || !session.countryCode) {
            countEl.classList.add("counting");
        }
        if (session.username) {
            countEl.classList.add("active");
        }
        li.appendChild(countEl);

        const userKey = session.username ? ("u:" + session.username) :
            (session.ipAddress ? ("i:" + session.ipAddress) : ("s:" + session.sessionId));
        li.setAttribute("data-user-key", userKey);

        if (this.isGroupView && nodeId) {
            li.setAttribute("data-node-id", nodeId);
            const key = state.appId + ":event:" + state.eventId;
            const currentFilter = this.sessionFilterByDisplay[key];
            if (currentFilter && String(currentFilter) !== String(nodeId)) {
                li.classList.add("filtered-out");
            }
        }

        const inactiveInterval = session.inactiveInterval || 0;
        if (inactiveInterval > 0) {
            li.setAttribute("data-inactive-interval", String(inactiveInterval));
        }

        if (session.tempResident) {
            li.setAttribute("data-temp-resident", "true");
            li.classList.add("inactive");
        }

        let flagSrc = "";
        let countryCode = "";
        let countryName = "";
        if (session.countryCode) {
            countryCode = session.countryCode;
            const code = countryCode.toLowerCase();
            const countryInfo = (typeof countries !== "undefined" && countries[countryCode])
                ? countries[countryCode]
                : null;
            flagSrc = this.flagsUrl + code + ".png";
            countryName = countryInfo ? countryInfo.name : countryCode;
            const img = document.createElement("img");
            img.className = "flag";
            img.src = flagSrc;
            img.alt = countryCode;
            img.title = countryName;
            li.appendChild(img);
        }

        if (session.username) {
            const usernameEl = document.createElement("div");
            usernameEl.className = "username";
            usernameEl.textContent = session.username;
            li.appendChild(usernameEl);
        }

        const createdAtText = this.formatSessionDate(session.createAt);
        const detailEl = document.createElement("div");
        detailEl.className = "detail";
        const pSid = document.createElement("p");
        pSid.textContent = session.sessionId;
        detailEl.appendChild(pSid);
        const pDate = document.createElement("p");
        pDate.textContent = createdAtText;
        detailEl.appendChild(pDate);
        if (session.ipAddress) {
            const pIp = document.createElement("p");
            pIp.textContent = session.ipAddress;
            detailEl.appendChild(pIp);
        }
        li.appendChild(detailEl);

        const lookupKey = this.getSessionLookupKey(nodeId, session.sessionId);
        const ipKey = (session.tempResident && session.ipAddress)
            ? ((this.isGroupView && nodeId ? nodeId + "\0" : "") + "i:" + session.ipAddress)
            : null;

        const entry = {
            key: lookupKey,
            sessionId: String(session.sessionId),
            nodeId: nodeId ? String(nodeId) : "",
            userKey,
            ipKey,
            username: session.username || "",
            ipAddress: session.ipAddress || "",
            flagSrc,
            countryCode,
            countryName,
            createdAtText,
            tempResident: !!session.tempResident,
            inactive: !!session.tempResident,
            inactiveInterval,
            activityCount: initialCount,
            displayedCount: initialCount,
            expiresAt: inactiveInterval > 0 ? (Date.now() + inactiveInterval * 1000) : 0,
            li,
            countEl
        };
        state.entries.set(lookupKey, entry);
        if (entry.tempResident) {
            state.tempResidentEntries.add(entry);
        }
        if (entry.inactive) {
            state.inactiveEntries.add(entry);
        }

        if (ipKey) {
            let set = state.tempResidentByIpKey.get(ipKey);
            if (!set) {
                set = new Set();
                state.tempResidentByIpKey.set(ipKey, set);
            }
            set.add(entry);
        }

        if (entry.expiresAt > 0) {
            this.ensureSessionSweepTimer();
        }

        if (insertBatches) {
            if (session.tempResident) {
                insertBatches.appendFrag.appendChild(li);
            } else {
                // Keep most recently added regular sessions at the front (matching prepend order)
                insertBatches.prependFrag.insertBefore(li, insertBatches.prependFrag.firstChild);
            }
        } else if (session.tempResident) {
            state.sessionsEl.appendChild(li);
        } else {
            state.sessionsEl.prepend(li);
        }
    }

    updateActivityCount(nodeId, exporterKey, sessionId, activityCount) {
        if (!sessionId) return;
        const displayEl = this.getDisplay(exporterKey);
        if (!displayEl) return;
        const state = this.getSessionDisplayState(displayEl);
        if (!state || !state.sessionsEl) return;

        const entry = this.getSessionEntry(state, nodeId, sessionId);
        if (!entry) return;

        const count = activityCount || 0;
        if (entry.activityCount !== count) {
            entry.activityCount = count;
            state.dirtyCountEntries.add(entry);
            this.scheduleUiFlush();
        }

        // Refresh insertion order for LRU eviction
        state.entries.delete(entry.key);
        state.entries.set(entry.key, entry);
        if (entry.tempResident) {
            state.tempResidentEntries.delete(entry);
            state.tempResidentEntries.add(entry);
        }
        if (entry.inactive) {
            state.inactiveEntries.delete(entry);
            state.inactiveEntries.add(entry);
        }
        if (entry.inactiveInterval > 0) {
            entry.expiresAt = Date.now() + entry.inactiveInterval * 1000;
            this.ensureSessionSweepTimer();
        }
    }

    updateStatelessActivity(nodeId, exporterKey, eventData) {
        const clientKey = eventData.clientKey;
        if (!clientKey) return;
        const displayEl = this.getDisplay(exporterKey);
        if (!displayEl) return;
        const state = this.getSessionDisplayState(displayEl);
        if (!state || !state.sessionsEl) return;

        const entry = this.getSessionEntry(state, nodeId, clientKey);
        if (entry) {
            entry.activityCount = (entry.activityCount || 0) + 1;
            state.dirtyCountEntries.add(entry);
            state.entries.delete(entry.key);
            state.entries.set(entry.key, entry);
            if (entry.tempResident) {
                state.tempResidentEntries.delete(entry);
                state.tempResidentEntries.add(entry);
            }
            if (entry.inactive) {
                state.inactiveEntries.delete(entry);
                state.inactiveEntries.add(entry);
            }
            entry.expiresAt = Date.now() + this.tempResidentInactiveSecs * 1000;
            this.ensureSessionSweepTimer();
            this.scheduleUiFlush();
        } else {
            const session = {
                sessionId: clientKey,
                ipAddress: eventData.ipAddress,
                countryCode: eventData.countryCode,
                activityCount: 1,
                createAt: eventData.startTime || Date.now(),
                inactiveInterval: this.tempResidentInactiveSecs,
                tempResident: true
            };
            this.addSession(state.sessionsEl, session, nodeId, null, state);
            this.scheduleSessionMetaUpdate(displayEl);
        }
    }

    setSessionFilter(appId, eventId, nodeId) {
        const key = appId + ":event:" + eventId;
        this.sessionFilterByDisplay[key] = nodeId || null;
        const displayEl = this.getDisplay(key);
        if (displayEl) {
            this.applySessionFilter(displayEl, nodeId || null);
        }
    }

    applySessionFilter(displayEl, targetNodeId) {
        const el = this.unwrapElement(displayEl);
        if (!el) return;
        const state = this.getSessionDisplayState(el);
        const sessionsEl = (state && state.sessionsEl) ? state.sessionsEl : el.querySelector("ul.sessions");
        if (!sessionsEl) return;

        const target = targetNodeId ? String(targetNodeId) : null;
        const children = sessionsEl.children;
        for (let i = 0; i < children.length; i++) {
            const li = children[i];
            if (!target) {
                li.classList.remove("filtered-out");
            } else {
                const nid = li.getAttribute("data-node-id");
                li.classList.toggle("filtered-out", String(nid) !== target);
            }
        }
    }

    updateSessionNodeFilterButtons(displayEl) {
        const el = this.unwrapElement(displayEl);
        if (!this.isGroupView || !el) return;
        const state = this.getSessionDisplayState(el);
        if (!state || !state.filterEl) return;

        const nodeCounts = {};
        if (state.entries.size > 0) {
            for (const entry of state.entries.values()) {
                if (entry.nodeId) {
                    nodeCounts[entry.nodeId] = (nodeCounts[entry.nodeId] || 0) + 1;
                }
            }
        } else if (state.sessionsEl && state.sessionsEl.children.length > 0) {
            const children = state.sessionsEl.children;
            for (let i = 0; i < children.length; i++) {
                const nid = children[i].getAttribute("data-node-id");
                if (nid) {
                    nodeCounts[nid] = (nodeCounts[nid] || 0) + 1;
                }
            }
        }

        const appId = state.appId;
        const eventId = state.eventId;
        const key = appId + ":event:" + eventId;
        const currentFilterNodeId = this.sessionFilterByDisplay[key];

        const buttons = state.filterEl.querySelectorAll(":scope > .btn-node");
        const visibilityParts = [];
        for (let i = 0; i < buttons.length; i++) {
            const nid = buttons[i].getAttribute("data-node-id");
            if (nid) {
                visibilityParts.push(nid + ":" + (nodeCounts[nid] > 0 ? 1 : 0));
            }
        }
        const visibilityKey = visibilityParts.join(",");
        if (state.lastNodeVisibilityKey !== visibilityKey) {
            state.lastNodeVisibilityKey = visibilityKey;
            for (let i = 0; i < buttons.length; i++) {
                const btn = buttons[i];
                const nid = btn.getAttribute("data-node-id");
                if (!nid) continue; // "All" button remains visible
                const count = nodeCounts[nid] || 0;
                btn.style.display = count > 0 ? "" : "none";
            }
        }

        if (currentFilterNodeId && (!nodeCounts[currentFilterNodeId] || nodeCounts[currentFilterNodeId] <= 0)) {
            for (let i = 0; i < buttons.length; i++) {
                const btn = buttons[i];
                if (!btn.getAttribute("data-node-id")) {
                    btn.classList.add("on");
                } else {
                    btn.classList.remove("on");
                }
            }
            this.setSessionFilter(appId, eventId, null);
        }
    }

    updateActiveUserCount(displayEl) {
        const el = this.unwrapElement(displayEl);
        if (!el) return;
        const state = this.getSessionDisplayState(el);
        if (!state) return;

        const userKeys = new Set();
        if (state.entries.size > 0) {
            for (const entry of state.entries.values()) {
                if (!entry.inactive && entry.userKey) {
                    userKeys.add(entry.userKey);
                }
            }
        } else if (state.sessionsEl && state.sessionsEl.children.length > 0) {
            const children = state.sessionsEl.children;
            for (let i = 0; i < children.length; i++) {
                const li = children[i];
                if (!li.classList.contains("inactive")) {
                    const ukey = li.getAttribute("data-user-key");
                    if (ukey) userKeys.add(ukey);
                }
            }
        }

        if (state.lastActiveUsersCount !== userKeys.size) {
            state.lastActiveUsersCount = userKeys.size;
            if (state.stats && state.stats.numberOfUsersEl) {
                state.stats.numberOfUsersEl.textContent = String(userKeys.size);
            } else {
                const numEl = state.displayEl.querySelector(".numberOfUsers");
                if (numEl) numEl.textContent = String(userKeys.size);
            }
        }
    }

    toggleSessionTableView(sessionBoxEl) {
        const boxEl = this.unwrapElement(sessionBoxEl);
        if (!boxEl) return;
        const tableWrap = boxEl.querySelector(".session-table-wrap");
        if (tableWrap && tableWrap.getClientRects().length > 0) {
            this.closeSessionTableView(boxEl);
        } else {
            this.openSessionTableView(boxEl);
        }
    }

    openSessionTableView(sessionBoxEl) {
        const boxEl = this.unwrapElement(sessionBoxEl);
        if (!boxEl) return;
        boxEl.classList.add("is-table-view");
        const statCards = boxEl.querySelectorAll(".stat-card.stat-users, .stat-card:has(.numberOfUsers)");
        for (let i = 0; i < statCards.length; i++) {
            statCards[i].classList.add("active");
        }
        this.renderSessionTable(boxEl);
    }

    closeSessionTableView(sessionBoxEl) {
        const boxEl = this.unwrapElement(sessionBoxEl);
        if (!boxEl) return;
        const abortController = this.sessionTableAbortByBox.get(boxEl);
        if (abortController) {
            abortController.abort();
            this.sessionTableAbortByBox.delete(boxEl);
        }
        boxEl.classList.remove("is-table-view");
        const statCards = boxEl.querySelectorAll(".stat-card.stat-users, .stat-card:has(.numberOfUsers)");
        for (let i = 0; i < statCards.length; i++) {
            statCards[i].classList.remove("active");
        }
        const tableWrap = boxEl.querySelector(".session-table-wrap");
        if (tableWrap) {
            tableWrap.remove();
        }
    }

    renderSessionTable(sessionBoxEl) {
        const boxEl = this.unwrapElement(sessionBoxEl);
        if (!boxEl) return;
        const ground = boxEl.querySelector(".ground-panel");
        if (!ground) return;

        const prevAbort = this.sessionTableAbortByBox.get(boxEl);
        if (prevAbort) {
            prevAbort.abort();
        }
        const abortController = new AbortController();
        this.sessionTableAbortByBox.set(boxEl, abortController);
        const signal = abortController.signal;

        let tableWrap = ground.querySelector(".session-table-wrap");
        if (!tableWrap) {
            tableWrap = document.createElement("div");
            tableWrap.className = "session-table-wrap";
            ground.appendChild(tableWrap);
        } else {
            tableWrap.style.display = "";
        }

        const state = this.getSessionDisplayState(boxEl);
        const sessionList = [];
        const isGroup = this.isGroupView;

        if (state && state.entries.size > 0) {
            for (const entry of state.entries.values()) {
                if (entry.li.classList.contains("filtered-out")) continue;
                sessionList.push({
                    sid: entry.sessionId,
                    userKey: entry.userKey,
                    nodeId: entry.nodeId,
                    inactive: entry.inactive,
                    count: entry.activityCount || 0,
                    flagSrc: entry.flagSrc,
                    countryCode: entry.countryCode,
                    countryName: entry.countryName,
                    username: entry.username,
                    createdAt: entry.createdAtText,
                    ipAddress: entry.ipAddress
                });
            }
        } else {
            const sessionsEl = boxEl.querySelector("ul.sessions");
            if (sessionsEl) {
                const items = sessionsEl.children;
                for (let i = 0; i < items.length; i++) {
                    const li = items[i];
                    if (li.tagName !== "LI" || li.classList.contains("filtered-out")) continue;

                    const sid = li.getAttribute("data-sid") || "";
                    const userKey = li.getAttribute("data-user-key") || "";
                    const nodeId = li.getAttribute("data-node-id") || "";
                    const inactive = li.classList.contains("inactive");
                    const countEl = li.querySelector(":scope > .count");
                    const count = countEl ? countEl.textContent.trim() : "0";

                    const flagEl = li.querySelector(":scope > img.flag");
                    const flagSrc = flagEl ? (flagEl.getAttribute("src") || "") : "";
                    const countryCode = flagEl ? (flagEl.getAttribute("alt") || "") : "";
                    const countryName = flagEl ? (flagEl.getAttribute("title") || "") : "";

                    const usernameEl = li.querySelector(":scope > .username");
                    const username = usernameEl ? usernameEl.textContent.trim() : "";

                    const detailEl = li.querySelector(":scope > .detail");
                    const detailPs = detailEl ? detailEl.querySelectorAll(":scope > p") : [];
                    const createdAt = detailPs[1] ? detailPs[1].textContent.trim() : "";
                    const ipAddress = detailPs[2] ? detailPs[2].textContent.trim() : "";

                    sessionList.push({
                        sid,
                        userKey,
                        nodeId,
                        inactive,
                        count: parseInt(count, 10) || 0,
                        flagSrc,
                        countryCode,
                        countryName,
                        username,
                        createdAt,
                        ipAddress
                    });
                }
            }
        }

        // Unique active users count
        const uniqueUserKeys = new Set();
        for (let i = 0; i < sessionList.length; i++) {
            const s = sessionList[i];
            if (!s.inactive && s.userKey) {
                uniqueUserKeys.add(s.userKey);
            }
        }
        const activeUsersCount = uniqueUserKeys.size;

        const parts = [];
        parts.push('<div class="session-table-header">');
        parts.push('  <div class="table-title">');
        parts.push('    <i class="bi bi-people-fill me-1"></i> Active Users');
        parts.push(`    <span class="badge rounded-pill session-table-count ms-1" title="Unique Active Users">${activeUsersCount}</span>`);
        parts.push(`    <span class="total-sessions ms-2" style="font-size: 0.75rem; font-weight: normal; opacity: 0.85;">(${sessionList.length} session${sessionList.length === 1 ? "" : "s"})</span>`);
        parts.push('  </div>');
        parts.push('  <div class="table-actions">');
        parts.push('    <button type="button" class="btn btn-refresh-table bi bi-arrow-clockwise" title="Refresh"></button>');
        parts.push('    <button type="button" class="btn btn-close-table bi bi-x-lg" title="Close table view"></button>');
        parts.push('  </div>');
        parts.push('</div>');

        parts.push('<div class="session-table-body">');
        if (sessionList.length === 0) {
            parts.push('<div class="text-muted p-4 text-center">No active users</div>');
        } else {
            parts.push('<table class="table table-sm table-striped table-hover">');
            parts.push('  <thead><tr>');
            if (isGroup) {
                parts.push('    <th class="col-node">Node</th>');
            }
            parts.push('    <th class="col-country">Country</th>');
            parts.push('    <th class="col-user">User</th>');
            parts.push('    <th class="col-ip">IP Address</th>');
            parts.push('    <th class="col-sid">Session ID</th>');
            parts.push('    <th class="text-end col-activities">Activities</th>');
            parts.push('    <th class="col-created">Created Time</th>');
            parts.push('  </tr></thead>');
            parts.push('  <tbody>');

            for (let i = 0; i < sessionList.length; i++) {
                const s = sessionList[i];
                const rowClass = s.inactive ? ' class="session-inactive text-muted"' : "";
                parts.push(`<tr${rowClass}>`);
                if (isGroup) {
                    parts.push(`<td><span class="badge text-bg-secondary">${this.escapeHtml(s.nodeId || "-")}</span></td>`);
                }
                parts.push("<td>");
                if (s.flagSrc) {
                    parts.push(`<span class="flag-wrap" title="${this.escapeHtml(s.countryName)}"><img class="flag" src="${this.escapeHtml(s.flagSrc)}" alt="${this.escapeHtml(s.countryCode)}"> <span class="country-code">${this.escapeHtml(s.countryCode)}</span></span>`);
                } else {
                    parts.push("-");
                }
                parts.push("</td>");
                parts.push("<td>");
                if (s.username) {
                    parts.push(`<span class="fw-semibold">${this.escapeHtml(s.username)}</span>`);
                } else {
                    parts.push('<span class="text-muted fst-italic">Anonymous</span>');
                }
                parts.push("</td>");
                parts.push(`<td>${s.ipAddress ? this.escapeHtml(s.ipAddress) : "-"}</td>`);
                parts.push(`<td><code class="session-id" title="${this.escapeHtml(s.sid)}">${this.escapeHtml(s.sid)}</code></td>`);
                parts.push(`<td class="text-end"><span class="fw-bold">${s.count}</span></td>`);
                parts.push(`<td>${s.createdAt ? this.escapeHtml(s.createdAt) : "-"}</td>`);
                parts.push("</tr>");
            }

            parts.push('  </tbody>');
            parts.push('</table>');
        }
        parts.push('</div>');

        tableWrap.innerHTML = parts.join("");

        const closeBtn = tableWrap.querySelector(".btn-close-table");
        if (closeBtn) {
            closeBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                this.closeSessionTableView(boxEl);
            }, { signal });
        }

        const refreshBtn = tableWrap.querySelector(".btn-refresh-table");
        if (refreshBtn) {
            refreshBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                this.renderSessionTable(boxEl);
            }, { signal });
        }
    }

    escapeHtml(str) {
        if (!str) return "";
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    mergeChartDataPair(activityData, sessionData) {
        if (!activityData && !sessionData) return null;
        if (!activityData) return { activity: null, session: sessionData };
        if (!sessionData) return { activity: activityData, session: null };

        const actLabels = activityData.labels || [];
        const sesLabels = sessionData.labels || [];
        if (!actLabels.length || !sesLabels.length) {
            return { activity: activityData, session: sessionData };
        }

        const actStart = dayjs(actLabels[0]).valueOf();
        const actEnd = dayjs(actLabels[actLabels.length - 1]).valueOf();
        const sesStart = dayjs(sesLabels[0]).valueOf();
        const sesEnd = dayjs(sesLabels[sesLabels.length - 1]).valueOf();

        // Limit the union to the overlapping valid window (higher of start times to avoid 0-filling unqueried past)
        const effectiveStartTime = Math.max(actStart, sesStart);
        const effectiveEndTime = Math.max(actEnd, sesEnd);

        const timeMap = new Map();
        for (let i = 0; i < actLabels.length; i++) {
            const label = actLabels[i];
            const ts = dayjs(label).valueOf();
            if (ts >= effectiveStartTime && ts <= effectiveEndTime) {
                if (!timeMap.has(ts)) {
                    timeMap.set(ts, label);
                }
            }
        }
        for (let i = 0; i < sesLabels.length; i++) {
            const label = sesLabels[i];
            const ts = dayjs(label).valueOf();
            if (ts >= effectiveStartTime && ts <= effectiveEndTime) {
                if (!timeMap.has(ts)) {
                    timeMap.set(ts, label);
                }
            }
        }

        const sortedTimestamps = Array.from(timeMap.keys()).sort((a, b) => a - b);
        const unionLabels = sortedTimestamps.map(ts => timeMap.get(ts));

        const actDataMap = new Map();
        const actD1 = activityData.data1 || [];
        const actD2 = activityData.data2 || [];
        for (let i = 0; i < actLabels.length; i++) {
            actDataMap.set(dayjs(actLabels[i]).valueOf(), {
                d1: actD1[i] !== undefined ? actD1[i] : 0,
                d2: actD2[i] !== undefined ? actD2[i] : 0
            });
        }
        const newActData1 = new Array(unionLabels.length).fill(0);
        const newActData2 = new Array(unionLabels.length).fill(0);
        for (let i = 0; i < unionLabels.length; i++) {
            const item = actDataMap.get(sortedTimestamps[i]);
            if (item) {
                newActData1[i] = item.d1;
                newActData2[i] = item.d2;
            }
        }

        const sesDataMap = new Map();
        const sesD1 = sessionData.data1 || [];
        const sesD2 = sessionData.data2 || [];
        for (let i = 0; i < sesLabels.length; i++) {
            sesDataMap.set(dayjs(sesLabels[i]).valueOf(), {
                d1: sesD1[i] !== undefined ? sesD1[i] : 0,
                d2: sesD2[i] !== undefined ? sesD2[i] : 0
            });
        }
        const newSesData1 = new Array(unionLabels.length).fill(0);
        const newSesData2 = new Array(unionLabels.length).fill(0);
        for (let i = 0; i < unionLabels.length; i++) {
            const item = sesDataMap.get(sortedTimestamps[i]);
            if (item) {
                newSesData1[i] = item.d1;
                newSesData2[i] = item.d2;
            }
        }

        return {
            activity: {
                ...activityData,
                labels: unionLabels,
                data1: newActData1,
                data2: newActData2
            },
            session: {
                ...sessionData,
                labels: [...unionLabels],
                data1: newSesData1,
                data2: newSesData2
            }
        };
    }

    syncAndRenderCharts(appId) {
        const rawAct = this.rawActivityChartDataByApp[appId];
        const rawSes = this.rawSessionChartDataByApp[appId];
        const actChart = this.getChart(appId + ":data:activity");
        const sesChart = this.getChart(appId + ":data:session");

        if (rawAct && rawSes && actChart && sesChart) {
            const isSameOffset = (rawAct.dateOffset === rawSes.dateOffset);
            const isSameUnit = (rawAct.dateUnit === rawSes.dateUnit);
            const isSameBatch = Math.abs((rawAct.receivedAt || 0) - (rawSes.receivedAt || 0)) < 3000;

            let merged = null;
            if (isSameOffset && isSameUnit && isSameBatch) {
                merged = this.mergeChartDataPair(rawAct.chartData, rawSes.chartData);
            }

            if (merged) {
                actChart.ensureCanvas();
                sesChart.ensureCanvas();
                this.pruneDataPoints(merged.activity.labels, merged.activity.data1, merged.activity.data2, actChart.container);
                this.pruneDataPoints(merged.session.labels, merged.session.data1, merged.session.data2, sesChart.container);

                actChart.draw(rawAct.dateUnit, merged.activity.labels, merged.activity.data1, merged.activity.data2);
                actChart.dateOffset = rawAct.dateOffset;
                actChart.period = null;

                sesChart.draw(rawSes.dateUnit, merged.session.labels, merged.session.data1, merged.session.data2);
                sesChart.dateOffset = rawSes.dateOffset;
                sesChart.period = null;
                return;
            }
        }

        if (rawAct && actChart) {
            actChart.ensureCanvas();
            const labels = [...rawAct.chartData.labels];
            const data1 = [...rawAct.chartData.data1];
            const data2 = [...rawAct.chartData.data2];
            this.pruneDataPoints(labels, data1, data2, actChart.container);
            actChart.draw(rawAct.dateUnit, labels, data1, data2);
            actChart.dateOffset = rawAct.dateOffset;
            actChart.period = null;
        }
        if (rawSes && sesChart) {
            sesChart.ensureCanvas();
            const labels = [...rawSes.chartData.labels];
            const data1 = [...rawSes.chartData.data1];
            const data2 = [...rawSes.chartData.data2];
            this.pruneDataPoints(labels, data1, data2, sesChart.container);
            sesChart.draw(rawSes.dateUnit, labels, data1, data2);
            sesChart.dateOffset = rawSes.dateOffset;
            sesChart.period = null;
        }
    }

    processChartData(nodeId, appId, exporterType, eventId, exporterKey, chartData) {
        const dashboardChart = this.getChart(exporterKey);
        if (!dashboardChart) return;
        this.setLoading(appId, false);

        if (eventId === "activity") {
            const key = appId + ":event:" + eventId;
            if (!dashboardChart.isDrawn()) {
                if (!this.isGroupView || chartData.scope === "group") {
                    this.resetInterimTimer(key);
                }
            } else if (chartData.rolledUp) {
                if (this.isGroupView && nodeId) {
                    const actMap = this.activitiesByNode[key];
                    if (actMap && actMap[nodeId]) {
                        actMap[nodeId].interim = 0;
                        actMap[nodeId].errors = 0;
                        this.dirtyActivityStatus.add(key);
                        this.scheduleUiFlush();
                    }
                } else {
                    this.resetInterimActivityStatus(key);
                }
            }
        }

        const dateUnit = (chartData.rolledUp ? dashboardChart.dateUnit : (chartData.period || chartData.dateUnit));
        const dateOffset = (chartData.rolledUp ? dashboardChart.dateOffset : chartData.dateOffset);
        let labels = chartData.labels;
        let data1 = chartData.data1;
        let data2 = chartData.data2;

        if (!chartData.rolledUp) {
            if (this.isGroupView && chartData.scope !== "group" ||
                !this.isGroupView && chartData.scope === "group") {
                return;
            }

            if (!chartData.period) {
                if (eventId === "activity") {
                    this.rawActivityChartDataByApp[appId] = {
                        chartData: {
                            ...chartData,
                            labels: [...(chartData.labels || [])],
                            data1: [...(chartData.data1 || [])],
                            data2: [...(chartData.data2 || [])]
                        },
                        dateUnit,
                        dateOffset,
                        receivedAt: Date.now()
                    };
                    this.syncAndRenderCharts(appId);
                    return;
                } else if (eventId === "session") {
                    this.rawSessionChartDataByApp[appId] = {
                        chartData: {
                            ...chartData,
                            labels: [...(chartData.labels || [])],
                            data1: [...(chartData.data1 || [])],
                            data2: [...(chartData.data2 || [])]
                        },
                        dateUnit,
                        dateOffset,
                        receivedAt: Date.now()
                    };
                    this.syncAndRenderCharts(appId);
                    return;
                }
            }

            dashboardChart.ensureCanvas();
            if (!chartData.period) {
                this.pruneDataPoints(labels, data1, data2, dashboardChart.container);
            }
            dashboardChart.draw(dateUnit, labels, data1, data2);
            dashboardChart.dateOffset = dateOffset;
            dashboardChart.period = chartData.period || null;
        } else if (dashboardChart.isDrawn() && !dateOffset && !dashboardChart.period) {
            const label = labels && labels.length ? labels[0] : null;
            const delta = data1 && data1.length ? data1[0] : 0;
            const aux = data2 && data2.length ? data2[0] : null;
            if (label) {
                const diff = this.trackRollupDiff(nodeId, exporterKey, label, delta, aux);
                if (diff.isFirstForLabel || diff.deltaDiff !== 0 || (diff.auxDiff !== null && diff.auxDiff !== 0)) {
                    dashboardChart.applyRollup(label, diff.deltaDiff, diff.auxDiff, this.isGroupView, dateUnit);
                    this.pruneDataPoints(
                        dashboardChart.getLabels(),
                        dashboardChart.getDataset(0),
                        dashboardChart.getDataset(1),
                        dashboardChart.container
                    );
                    dashboardChart.requestUpdate();
                }
                if (eventId === "activity") {
                    if (diff.isFirstForLabel) {
                        const key = appId + ":event:" + eventId;
                        this.resetInterimTimer(key);
                    }
                    const otherChart = this.getChart(appId + ":data:session");
                    if (otherChart && otherChart.isDrawn()) {
                        const otherLabels = otherChart.getLabels();
                        if (otherLabels && !otherLabels.includes(label)) {
                            otherChart.applyRollup(label, 0, 0, this.isGroupView, dateUnit);
                            this.pruneDataPoints(
                                otherChart.getLabels(),
                                otherChart.getDataset(0),
                                otherChart.getDataset(1),
                                otherChart.container
                            );
                            otherChart.requestUpdate();
                        }
                    }
                } else if (eventId === "session") {
                    const otherChart = this.getChart(appId + ":data:activity");
                    if (otherChart && otherChart.isDrawn()) {
                        const otherLabels = otherChart.getLabels();
                        if (otherLabels && !otherLabels.includes(label)) {
                            otherChart.applyRollup(label, 0, 0, this.isGroupView, dateUnit);
                            this.pruneDataPoints(
                                otherChart.getLabels(),
                                otherChart.getDataset(0),
                                otherChart.getDataset(1),
                                otherChart.container
                            );
                            otherChart.requestUpdate();
                        }
                    }
                }
            }
        }
    }

    trackRollupDiff(nodeId, exporterKey, label, delta, aux) {
        if (!this.rollupsByNode[exporterKey]) {
            this.rollupsByNode[exporterKey] = {};
        }
        const labelMap = this.rollupsByNode[exporterKey];
        let isFirstForLabel = false;
        if (!labelMap[label]) {
            labelMap[label] = {};
            isFirstForLabel = true;
            const keys = Object.keys(labelMap);
            if (keys.length > 50) {
                delete labelMap[keys[0]];
            }
        }
        const nodeEntries = labelMap[label];
        const nid = nodeId || "unknown";
        const prev = nodeEntries[nid] || { delta: 0, aux: 0 };
        const currentDelta = delta || 0;
        const currentAux = (aux !== null && aux !== undefined) ? aux : null;

        const deltaDiff = currentDelta - prev.delta;
        let auxDiff = null;
        if (currentAux !== null) {
            auxDiff = currentAux - (prev.aux !== null ? prev.aux : 0);
        }

        nodeEntries[nid] = { delta: currentDelta, aux: currentAux };
        return { deltaDiff, auxDiff, isFirstForLabel };
    }

    pruneDataPoints(labels, data1, data2, container) {
        if (this.cachedCanvasWidth === 0) {
            let w = 0;
            const target = this.unwrapElement(container);
            if (target) {
                const canvas = target.querySelector(":scope > canvas");
                w = canvas ? canvas.clientWidth : 0;
                if (w === 0) w = target.clientWidth;
            }
            if (w === 0) {
                for (let key in this.charts) {
                    const dashboardChart = this.charts[key];
                    if (dashboardChart && dashboardChart.container) {
                        const canvas = dashboardChart.container.querySelector(":scope > canvas");
                        w = canvas ? canvas.clientWidth : 0;
                        if (w === 0) w = dashboardChart.container.clientWidth;
                        if (w > 0) break;
                    }
                }
            }
            if (w > 0) {
                this.cachedCanvasWidth = w;
            }
        }
        let maxLabels = 0;
        if (this.cachedCanvasWidth > 0) {
            const w = this.cachedCanvasWidth;
            const effectiveWidth = Math.max(0, w - 65);
            const step = Math.min(18, Math.max(14, 12 + Math.round(w / 200)));
            maxLabels = Math.floor(effectiveWidth / step);
        }
        if (maxLabels > 0) {
            const delCnt = labels.length - maxLabels;
            if (delCnt > 0) {
                labels.splice(0, delCnt);
                data1.splice(0, delCnt);
                data2.splice(0, delCnt);
            }
        }
    }

    getMaxStartDatetime(appId) {
        let result = "";
        for (let key in this.charts) {
            if (key.startsWith(appId + ":")) {
                const dashboardChart = this.charts[key];
                if (dashboardChart && dashboardChart.isDrawn()) {
                    const labels = dashboardChart.getLabels();
                    if (labels.length && labels[0] > result) {
                        result = labels[0];
                    }
                }
            }
        }
        return result;
    }

    destroy() {
        this.enable = false;
        this.visible = false;
        if (this.uiFlushFrameId !== null) {
            if (typeof cancelAnimationFrame === "function") {
                cancelAnimationFrame(this.uiFlushFrameId);
            } else {
                clearTimeout(this.uiFlushFrameId);
            }
            this.uiFlushFrameId = null;
        }
        if (this.sessionMetaFlushFrameId !== null) {
            if (typeof cancelAnimationFrame === "function") {
                cancelAnimationFrame(this.sessionMetaFlushFrameId);
            } else {
                clearTimeout(this.sessionMetaFlushFrameId);
            }
            this.sessionMetaFlushFrameId = null;
        }
        if (this.overflowArrivalTimer) {
            clearInterval(this.overflowArrivalTimer);
            this.overflowArrivalTimer = null;
        }
        if (this.sessionSweepTimer) {
            clearInterval(this.sessionSweepTimer);
            this.sessionSweepTimer = null;
        }
        for (const key in this.consoles) {
            const state = this.consoleStateByElement.get(this.consoles[key]);
            if (state) {
                if (state.timer) clearTimeout(state.timer);
                if (state.prevTimer) clearTimeout(state.prevTimer);
            }
        }
        for (const key in this.indicators) {
            const el = this.indicators[key];
            if (el) {
                const timer = this.indicatorBlinkTimers.get(el);
                if (timer) clearTimeout(timer);
                const barEl = el.querySelector(":scope > .sampling-timer-bar");
                if (barEl) {
                    const barState = this.samplingTimerStateByElement.get(barEl);
                    if (barState) {
                        if (barState.timer) clearInterval(barState.timer);
                        if (barState.anim) barState.anim.cancel();
                    }
                }
            }
        }
        for (const state of this.activeSessionStates) {
            const abortController = this.sessionTableAbortByBox.get(state.boxEl);
            if (abortController) {
                abortController.abort();
            }
        }
        this.pendingActivityStatus = {};
        this.dirtyActivityStatus.clear();
        this.dirtyCurrentCounts.clear();
        this.dirtySqlTraces.clear();
        this.pendingBlinkIndicators.clear();
        this.pendingOverflowArrivals = {};
        this.pendingSessionMetaDisplays.clear();
        this.activityStatusDomCache = {};
        this.activeSessionStates.clear();
        this.formattedDateCache.clear();
        this.sqlTraceDisplays = {};
        this.sqlTracesByKey = {};
        Object.values(this.painters).forEach((painter) => {
            if (painter && typeof painter.destroy === "function") {
                painter.destroy();
            }
        });
        this.painters = {};
        Object.values(this.charts).forEach((chart) => {
            if (chart && typeof chart.destroy === "function") {
                chart.destroy();
            }
        });
        this.charts = {};
        this.displays = {};
        this.consoles = {};
        this.indicators = {};
    }
}

/**
 * The MetricsViewer component for the AppMon dashboard.
 * Dedicated to managing real-time node and application metrics,
 * sparkline history charts, and metric detail popovers.
 *
 * @version 4.5
 * @last-modified 2026-12-19
 */
class MetricsViewer {
    constructor() {
        this.metrics = {};
        this.metricHistories = {};
        this.maxMetricHistory = 30;
        this.activePopoverKey = null;
        this.popoverCache = null;
        this.expandedBars = new Set();
        this.expandedCardsByBar = new WeakMap();
        this.expandedCardsByKey = new Map();
        this.panelResizeObserver = null;
        this.themeObserver = null;
    }

    unwrapElement(target) {
        if (!target) return null;
        return target.nodeType ? target : (target[0] || null);
    }

    isDarkMode() {
        return document.documentElement.getAttribute("data-bs-theme") === "dark" ||
            document.body.classList.contains("dark-mode");
    }

    ensureObservers() {
        if (!this.panelResizeObserver && typeof ResizeObserver !== "undefined") {
            this.panelResizeObserver = new ResizeObserver((entries) => {
                for (let i = 0; i < entries.length; i++) {
                    const panel = entries[i].target;
                    const barEl = panel.closest(".node.metrics-bar");
                    if (barEl && this.expandedBars.has(barEl)) {
                        const cardMap = this.expandedCardsByBar.get(barEl);
                        if (cardMap) {
                            for (const [historyKey, card] of cardMap.entries()) {
                                const history = this.metricHistories[historyKey];
                                this.renderDetailCard(card, history || null, card.fallbackTitle);
                            }
                        }
                    }
                }
            });
        }
        if (!this.themeObserver && typeof MutationObserver !== "undefined") {
            this.themeObserver = new MutationObserver(() => {
                if (this.activePopoverKey) {
                    this.renderPopoverChart();
                }
                for (const barEl of this.expandedBars) {
                    const cardMap = this.expandedCardsByBar.get(barEl);
                    if (cardMap) {
                        for (const [historyKey, card] of cardMap.entries()) {
                            const history = this.metricHistories[historyKey];
                            this.renderDetailCard(card, history || null, card.fallbackTitle);
                        }
                    }
                }
            });
            this.themeObserver.observe(document.documentElement, {
                attributes: true,
                attributeFilter: ["data-bs-theme"]
            });
            if (document.body) {
                this.themeObserver.observe(document.body, {
                    attributes: true,
                    attributeFilter: ["class"]
                });
            }
        }
    }

    putMetric(nodeId, appId, metricId, metricEl) {
        const el = this.unwrapElement(metricEl);
        if (!el) return;
        const exporterKey = appId + ":metric:" + metricId;
        const key = nodeId + ":" + exporterKey;
        const dd = el.querySelector("dd:not(.sparkline-wrap)");
        const nameEl = el.querySelector("dt .name");
        const entry = {
            el,
            nodeId,
            appId,
            metricId,
            exporterKey,
            historyKey: key,
            isAppMetric: !!el.closest(".app-metrics"),
            titleText: nameEl ? nameEl.textContent.trim() : metricId,
            dd,
            valEl: dd ? dd.querySelector(".value") : null,
            unitEl: dd ? dd.querySelector(".unit") : null,
            sparklineCanvas: el.querySelector("canvas.sparkline"),
            lastText: null,
            lastUnit: null,
            lastData: null,
            titleDirty: false
        };
        el.dataset.historyKey = key;
        el.addEventListener("mouseenter", () => {
            if (entry.titleDirty && entry.lastData) {
                entry.titleDirty = false;
                el.setAttribute("title", JSON.stringify(entry.lastData, null, 2));
            }
        }, { passive: true });
        this.metrics[key] = entry;
    }

    getMetric(nodeId, exporterKey) {
        return this.metrics[nodeId + ":" + exporterKey] || null;
    }

    processMessage(nodeId, message) {
        const idx1 = message.indexOf(":");
        const idx2 = (idx1 !== -1 ? message.indexOf(":", idx1 + 1) : -1);
        const idx3 = (idx2 !== -1 ? message.indexOf(":", idx2 + 1) : -1);
        if (idx3 === -1) {
            return;
        }

        const appId = message.substring(0, idx1);
        let exporterType = message.substring(idx1 + 1, idx2);
        const metricId = message.substring(idx2 + 1, idx3);

        if (exporterType.includes("/")) {
            exporterType = exporterType.split("/")[0];
        }

        if (exporterType === "metric") {
            const exporterKey = appId + ":metric:" + metricId;
            const messageContent = message.substring(idx3 + 1);
            if (messageContent.length) {
                try {
                    const metricData = JSON.parse(messageContent);
                    this.processMetricData(nodeId, appId, exporterType, metricId, exporterKey, metricData);
                } catch (e) {
                    console.error("Failed to parse metric data:", e, messageContent);
                }
            }
        }
    }

    processMetricData(nodeId, appId, exporterType, metricId, exporterKey, metricData) {
        const entry = this.getMetric(nodeId, exporterKey);
        const historyKey = nodeId + ":" + exporterKey;
        if (entry) {
            const dd = entry.dd;
            if (dd) {
                if (!entry.valEl) {
                    dd.textContent = "";
                    const valEl = document.createElement("span");
                    valEl.className = "value";
                    dd.appendChild(valEl);
                    entry.valEl = valEl;
                    if (metricData.unit) {
                        const unitEl = document.createElement("small");
                        unitEl.className = "unit";
                        unitEl.textContent = metricData.unit;
                        dd.appendChild(unitEl);
                        entry.unitEl = unitEl;
                        entry.lastUnit = metricData.unit;
                    }
                } else if (entry.unitEl && !entry.lastUnit && !entry.unitEl.textContent && metricData.unit) {
                    entry.unitEl.textContent = metricData.unit;
                    entry.lastUnit = metricData.unit;
                }
            }
            let formatted = metricData.format || "";
            if (metricData.data) {
                for (let key in metricData.data) {
                    formatted = formatted.replace("{" + key + "}", metricData.data[key]);
                }
            }
            if (entry.valEl && entry.lastText !== formatted) {
                entry.lastText = formatted;
                entry.valEl.textContent = formatted;
            }
            if (entry.el && metricData.data) {
                const hasWarn = (Number(metricData.data.slow) > 0 || Number(metricData.data.errors) > 0);
                entry.el.classList.toggle("metric-warn", hasWarn);
            }
            entry.lastData = metricData.data;
            entry.titleDirty = true;

            // Record history and render sparkline
            this.recordMetricHistory(historyKey, metricId, metricData, formatted);
            if (entry.sparklineCanvas) {
                this.renderSparkline(entry.sparklineCanvas, historyKey, metricId);
            }

            // Update popover chart if this metric is currently displayed
            if (this.activePopoverKey === historyKey) {
                this.renderPopoverChart();
            }

            // Update any expanded inline detail cards for this metric
            const expandedCards = this.expandedCardsByKey.get(historyKey);
            if (expandedCards && expandedCards.size > 0) {
                const history = this.metricHistories[historyKey];
                for (const card of expandedCards) {
                    this.renderDetailCard(card, history, card.fallbackTitle);
                }
            }
        }
    }

    recordMetricHistory(historyKey, metricId, metricData, formatted) {
        if (!this.metricHistories[historyKey]) {
            this.metricHistories[historyKey] = [];
        }
        const history = this.metricHistories[historyKey];
        const data = metricData.data || {};

        let val1 = 0;
        let val2 = null;
        let label1 = "Value";
        let label2 = null;

        if (metricId === "cpu") {
            val1 = (typeof data.processCpu === "number" ? data.processCpu : 0);
            val2 = (typeof data.systemCpu === "number" && data.systemCpu >= 0 ? data.systemCpu : null);
            label1 = "Process CPU";
            label2 = "System CPU";
        } else if (metricId === "heap") {
            val1 = (typeof data.used === "number" ? data.used : 0);
            val2 = (typeof data.max === "number" && data.max > 0 ? data.max : (typeof data.committed === "number" ? data.committed : null));
            label1 = "Used Memory";
            label2 = (typeof data.max === "number" && data.max > 0 ? "Max Memory" : "Committed");
        } else if (metricId.endsWith("-tp") || metricId === "tp") {
            val1 = (typeof data.active === "number" ? data.active : 0);
            val2 = (typeof data.total === "number" ? data.total : null);
            label1 = "Active Threads";
            label2 = "Total Threads";
        } else if (metricId.startsWith("cp") || metricId.endsWith("-cp") || metricId === "cp" || data.poolName) {
            val1 = (typeof data.used === "number" ? data.used : (typeof data.active === "number" ? data.active : 0));
            val2 = (typeof data.total === "number" ? data.total : (typeof data.max === "number" ? data.max : null));
            label1 = "Used Connections";
            label2 = "Total Connections";
        } else if (metricId.endsWith("-sql") || metricId === "sql") {
            val1 = (typeof data.qps === "number" ? data.qps : 0);
            val2 = (typeof data.avgMs === "number" ? data.avgMs : (typeof data.maxMs === "number" ? data.maxMs : null));
            label1 = "QPS";
            label2 = (typeof data.avgMs === "number" ? "Avg Latency (ms)" : "Max Latency (ms)");
        } else {
            // Determine primary and secondary values from format string if available
            const formatKeys = [];
            if (metricData.format) {
                const matches = metricData.format.match(/\{([a-zA-Z0-9_-]+)\}/g);
                if (matches) {
                    matches.forEach(m => {
                        const k = m.slice(1, -1);
                        if (typeof data[k] === "number" && !formatKeys.includes(k)) {
                            formatKeys.push(k);
                        }
                    });
                }
            }
            if (formatKeys.length > 0) {
                val1 = data[formatKeys[0]];
                label1 = formatKeys[0];
                if (formatKeys.length > 1) {
                    val2 = data[formatKeys[1]];
                    label2 = formatKeys[1];
                }
            } else {
                const priorityKeys = ["used", "active", "current", "count", "value", "total"];
                const numKeys = Object.keys(data).filter(k => typeof data[k] === "number");
                const pKey = priorityKeys.find(k => typeof data[k] === "number");
                if (pKey) {
                    val1 = data[pKey];
                    label1 = pKey;
                    const remKeys = numKeys.filter(k => k !== pKey);
                    if (remKeys.length > 0) {
                        val2 = data[remKeys[0]];
                        label2 = remKeys[0];
                    }
                } else if (numKeys.length > 0) {
                    val1 = data[numKeys[0]];
                    label1 = numKeys[0];
                    if (numKeys.length > 1) {
                        val2 = data[numKeys[1]];
                        label2 = numKeys[1];
                    }
                }
            }
        }

        history.push({
            time: Date.now(),
            val1,
            val2,
            label1,
            label2,
            formatted,
            unit: metricData.unit || "",
            title: metricData.title || metricId,
            metricId,
            data
        });

        if (history.length > this.maxMetricHistory) {
            history.shift();
        }
    }

    renderSparkline(canvas, historyKey, metricId) {
        const history = this.metricHistories[historyKey];
        if (!history || history.length < 2) return;

        const dpr = window.devicePixelRatio || 1;
        const width = 48;
        const height = 16;
        if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
            canvas.width = width * dpr;
            canvas.height = height * dpr;
        }

        const ctx = canvas.getContext("2d");
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, width, height);

        let min = Infinity;
        let max = -Infinity;
        for (let i = 0; i < history.length; i++) {
            const v = history[i].val1;
            if (v < min) min = v;
            if (v > max) max = v;
        }
        if (metricId === "cpu") {
            min = 0;
            max = Math.max(max, 100);
        } else if (max === min) {
            max += 1;
            min = Math.max(0, min - 1);
        }
        const range = max - min || 1;
        const paddingY = 2;
        const paddingX = 2;
        const usableH = height - (paddingY * 2);
        const usableW = width - (paddingX * 2);
        const stepX = usableW / (history.length - 1);

        const points = [];
        for (let i = 0; i < history.length; i++) {
            const x = paddingX + (i * stepX);
            const normY = (history[i].val1 - min) / range;
            const y = height - paddingY - (normY * usableH);
            points.push({ x, y });
        }

        const isHigh = (metricId === "cpu" && history[history.length - 1].val1 >= 85);
        const strokeColor = isHigh ? "#ef4444" : "#0284c7";
        const fillColor = isHigh ? "rgba(239, 68, 68, 0.3)" : "rgba(2, 132, 199, 0.25)";

        // Gradient Fill
        ctx.beginPath();
        ctx.moveTo(points[0].x, height);
        points.forEach(p => ctx.lineTo(p.x, p.y));
        ctx.lineTo(points[points.length - 1].x, height);
        ctx.closePath();
        ctx.fillStyle = fillColor;
        ctx.fill();

        // Stroke Line
        ctx.beginPath();
        points.forEach((p, idx) => {
            if (idx === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
        });
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = 1.2;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.stroke();

        // Last Point Dot
        const last = points[points.length - 1];
        ctx.beginPath();
        ctx.arc(last.x, last.y, 1.8, 0, Math.PI * 2);
        ctx.fillStyle = strokeColor;
        ctx.fill();

        ctx.restore();
    }

    getPopoverElements() {
        const root = document.getElementById("metric-popover");
        if (!root) return null;
        if (!this.popoverCache || this.popoverCache.root !== root) {
            this.popoverCache = {
                root,
                arrow: root.querySelector(".popover-arrow"),
                title: root.querySelector(".popover-title"),
                current: root.querySelector(".popover-current"),
                statMin: root.querySelector(".stat-min"),
                statMax: root.querySelector(".stat-max"),
                statAvg: root.querySelector(".stat-avg"),
                details: root.querySelector(".popover-details"),
                canvas: root.querySelector("canvas.popover-chart")
            };
        }
        return this.popoverCache;
    }

    toggleMetricPopover(exporterKey, metricEl, nodeId) {
        const historyKey = nodeId ? (nodeId + ":" + exporterKey) : exporterKey;
        if (this.activePopoverKey === historyKey) {
            this.hideMetricPopover();
        } else {
            this.showMetricPopover(exporterKey, metricEl, nodeId);
        }
    }

    showMetricPopover(exporterKey, metricEl, nodeId) {
        const el = this.unwrapElement(metricEl);
        if (!el) return;
        const historyKey = nodeId ? (nodeId + ":" + exporterKey) : exporterKey;
        const history = this.metricHistories[historyKey];
        if (!history || !history.length) return;

        this.activePopoverKey = historyKey;

        const pop = this.getPopoverElements();
        if (!pop) return;

        const rect = el.getBoundingClientRect();
        const offsetTop = rect.top + window.scrollY;
        const offsetLeft = rect.left + window.scrollX;
        const mWidth = rect.width;
        const mHeight = rect.height;
        const pWidth = 310;

        let top = offsetTop + mHeight + 7;
        let left = offsetLeft + (mWidth / 2) - (pWidth / 2);
        left = Math.max(10, Math.min(left, document.documentElement.clientWidth - pWidth - 10));

        const arrowLeft = offsetLeft + (mWidth / 2) - left;
        if (pop.arrow) {
            pop.arrow.style.left = Math.max(14, Math.min(arrowLeft, pWidth - 18)) + "px";
        }

        const popover = pop.root;
        popover.style.top = top + "px";
        popover.style.left = left + "px";
        if (popover.style.display === "none" || getComputedStyle(popover).display === "none") {
            popover.style.display = "block";
            if (typeof popover.animate === "function") {
                popover.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: "ease-out" });
            }
        }
        this.renderPopoverChart();
    }

    hideMetricPopover() {
        this.activePopoverKey = null;
        const popover = document.getElementById("metric-popover");
        if (popover) {
            popover.style.display = "none";
        }
    }

    appendDetailItem(container, label, value) {
        const span = document.createElement("span");
        const strong = document.createElement("strong");
        strong.textContent = label + ":";
        span.appendChild(strong);
        span.appendChild(document.createTextNode(String(value)));
        container.appendChild(span);
    }

    renderPopoverChart() {
        if (!this.activePopoverKey) return;
        const history = this.metricHistories[this.activePopoverKey];
        if (!history || !history.length) return;

        const pop = this.getPopoverElements();
        if (!pop) return;
        this.renderDetailCard(pop, history);
    }

    createDetailCardElement(historyKey, titleText, scopeLabel, isAppMetric = false) {
        const card = document.createElement("div");
        card.className = isAppMetric ? "metric-detail-card is-app-metric" : "metric-detail-card";
        card.dataset.historyKey = historyKey;

        const header = document.createElement("div");
        header.className = "popover-header";

        const titleArea = document.createElement("div");
        titleArea.className = "popover-title-area";
        const titleEl = document.createElement("span");
        titleEl.className = "popover-title";
        titleEl.textContent = titleText || "";
        const currentEl = document.createElement("span");
        currentEl.className = "popover-current";
        currentEl.textContent = "-";
        titleArea.appendChild(titleEl);
        titleArea.appendChild(currentEl);
        header.appendChild(titleArea);

        if (scopeLabel) {
            const badge = document.createElement("span");
            badge.className = "metric-scope-badge";
            badge.textContent = scopeLabel;
            header.appendChild(badge);
        }

        const body = document.createElement("div");
        body.className = "popover-body";

        const chartWrap = document.createElement("div");
        chartWrap.className = "popover-chart-wrap";
        const canvas = document.createElement("canvas");
        canvas.className = "popover-chart";
        canvas.width = 286;
        canvas.height = 110;
        chartWrap.appendChild(canvas);

        const stats = document.createElement("div");
        stats.className = "popover-stats";
        const makeStat = (label, cls) => {
            const item = document.createElement("span");
            item.className = "stat-item";
            const lbl = document.createElement("span");
            lbl.className = "stat-label";
            lbl.textContent = label;
            const val = document.createElement("span");
            val.className = "stat-val " + cls;
            val.textContent = "-";
            item.appendChild(lbl);
            item.appendChild(val);
            return { item, val };
        };
        const minStat = makeStat("Min", "stat-min");
        const maxStat = makeStat("Max", "stat-max");
        const avgStat = makeStat("Avg", "stat-avg");
        stats.appendChild(minStat.item);
        stats.appendChild(maxStat.item);
        stats.appendChild(avgStat.item);

        const details = document.createElement("div");
        details.className = "popover-details";

        body.appendChild(chartWrap);
        body.appendChild(stats);
        body.appendChild(details);
        card.appendChild(header);
        card.appendChild(body);

        return {
            root: card,
            historyKey,
            fallbackTitle: titleText || "",
            title: titleEl,
            current: currentEl,
            statMin: minStat.val,
            statMax: maxStat.val,
            statAvg: avgStat.val,
            details,
            canvas
        };
    }

    isBarChartsExpanded(barEl) {
        const el = this.unwrapElement(barEl);
        return !!(el && this.expandedBars.has(el));
    }

    toggleBarCharts(barEl) {
        const el = this.unwrapElement(barEl);
        if (!el) return;
        if (this.expandedBars.has(el)) {
            this.collapseBarCharts(el);
        } else {
            this.expandBarCharts(el);
        }
    }

    isBarExpanded(barEl) {
        const el = this.unwrapElement(barEl);
        return !!(el && this.expandedBars.has(el));
    }

    expandAllBarCharts(barEls) {
        if (!barEls) return;
        for (let i = 0; i < barEls.length; i++) {
            const el = this.unwrapElement(barEls[i]);
            if (el && !this.expandedBars.has(el)) {
                this.expandBarCharts(el);
            }
        }
    }

    collapseAllBarCharts(barEls) {
        if (!barEls) return;
        for (let i = 0; i < barEls.length; i++) {
            const el = this.unwrapElement(barEls[i]);
            if (el && this.expandedBars.has(el)) {
                this.collapseBarCharts(el);
            }
        }
    }

    expandBarCharts(barEl) {
        const el = this.unwrapElement(barEl);
        if (!el) return;
        this.ensureObservers();
        this.hideMetricPopover();
        this.expandedBars.add(el);
        el.classList.add("charts-expanded");

        const btn = el.querySelector(".btn-toggle-charts");
        if (btn) {
            btn.classList.add("on");
            btn.setAttribute("aria-expanded", "true");
            btn.setAttribute("title", "Collapse metric charts");
        }

        let panel = el.querySelector(":scope > .metrics-charts-panel");
        if (!panel) {
            panel = document.createElement("div");
            panel.className = "metrics-charts-panel";
            el.appendChild(panel);
        }
        panel.style.display = "";

        if (this.panelResizeObserver) {
            this.panelResizeObserver.observe(panel);
        }
        this.syncBarCharts(el);
    }

    collapseBarCharts(barEl) {
        const el = this.unwrapElement(barEl);
        if (!el) return;
        this.expandedBars.delete(el);
        el.classList.remove("charts-expanded");

        const btn = el.querySelector(".btn-toggle-charts");
        if (btn) {
            btn.classList.remove("on");
            btn.setAttribute("aria-expanded", "false");
            btn.setAttribute("title", "Expand metric charts");
        }

        this.unregisterBarCards(el);
        const panel = el.querySelector(":scope > .metrics-charts-panel");
        if (panel) {
            if (this.panelResizeObserver) {
                this.panelResizeObserver.unobserve(panel);
            }
            panel.style.display = "none";
            panel.textContent = "";
        }
    }

    unregisterBarCards(barEl) {
        const cardMap = this.expandedCardsByBar.get(barEl);
        if (!cardMap) return;
        for (const [historyKey, card] of cardMap.entries()) {
            const set = this.expandedCardsByKey.get(historyKey);
            if (set) {
                set.delete(card);
                if (set.size === 0) {
                    this.expandedCardsByKey.delete(historyKey);
                }
            }
        }
        cardMap.clear();
    }

    getVisibleBarMetricEntries(barEl) {
        const entries = [];
        const collectFromGroup = (containerSelector) => {
            const container = barEl.querySelector(`:scope > ${containerSelector}`);
            if (!container || container.style.display === "none") return;
            const metricEls = container.querySelectorAll(":scope > .metric.available");
            for (let i = 0; i < metricEls.length; i++) {
                const mEl = metricEls[i];
                if (mEl.style.display === "none") continue;
                const historyKey = mEl.dataset.historyKey;
                const entry = historyKey ? this.metrics[historyKey] : null;
                if (entry) {
                    entries.push(entry);
                }
            }
        };
        collectFromGroup(".node-metrics");
        collectFromGroup(".app-metrics");
        return entries;
    }

    syncBarCharts(barEl) {
        const el = this.unwrapElement(barEl);
        if (!el || !this.expandedBars.has(el)) return;
        const panel = el.querySelector(":scope > .metrics-charts-panel");
        if (!panel) return;

        const visibleEntries = this.getVisibleBarMetricEntries(el);
        let prevCards = this.expandedCardsByBar.get(el);
        if (!prevCards) {
            prevCards = new Map();
            this.expandedCardsByBar.set(el, prevCards);
        }

        // Remove cards for metrics no longer visible
        const nextKeys = new Set(visibleEntries.map(e => e.historyKey));
        for (const [historyKey, card] of prevCards.entries()) {
            if (!nextKeys.has(historyKey)) {
                const set = this.expandedCardsByKey.get(historyKey);
                if (set) {
                    set.delete(card);
                    if (set.size === 0) this.expandedCardsByKey.delete(historyKey);
                }
                if (card.root.parentNode === panel) {
                    panel.removeChild(card.root);
                }
                prevCards.delete(historyKey);
            }
        }

        if (visibleEntries.length === 0) {
            panel.style.display = "none";
            return;
        }
        panel.style.display = "";

        for (let i = 0; i < visibleEntries.length; i++) {
            const entry = visibleEntries[i];
            let card = prevCards.get(entry.historyKey);
            if (!card) {
                const scopeLabel = entry.isAppMetric ? entry.appId : null;
                card = this.createDetailCardElement(entry.historyKey, entry.titleText, scopeLabel, entry.isAppMetric);
                prevCards.set(entry.historyKey, card);
                let keySet = this.expandedCardsByKey.get(entry.historyKey);
                if (!keySet) {
                    keySet = new Set();
                    this.expandedCardsByKey.set(entry.historyKey, keySet);
                }
                keySet.add(card);
                panel.appendChild(card.root);
            } else if (panel.children[i] !== card.root) {
                panel.insertBefore(card.root, panel.children[i] || null);
            }
            const history = this.metricHistories[entry.historyKey] || null;
            this.renderDetailCard(card, history, entry.titleText);
        }
    }

    refreshExpandedBars() {
        for (const barEl of this.expandedBars) {
            if (barEl.style.display !== "none") {
                this.syncBarCharts(barEl);
            }
        }
    }

    renderDetailCard(card, history, fallbackTitle = "") {
        if (!card) return;
        if (!history || !history.length) {
            if (card.title && fallbackTitle) card.title.textContent = fallbackTitle;
            if (card.current) card.current.textContent = "-";
            if (card.statMin) card.statMin.textContent = "-";
            if (card.statMax) card.statMax.textContent = "-";
            if (card.statAvg) card.statAvg.textContent = "-";
            if (card.details) card.details.textContent = "";
            if (card.canvas) {
                const dpr = window.devicePixelRatio || 1;
                const width = card.canvas.clientWidth || 286;
                const height = 110;
                if (card.canvas.width !== Math.round(width * dpr) || card.canvas.height !== Math.round(height * dpr)) {
                    card.canvas.width = Math.round(width * dpr);
                    card.canvas.height = Math.round(height * dpr);
                }
                const ctx = card.canvas.getContext("2d");
                ctx.clearRect(0, 0, card.canvas.width, card.canvas.height);
            }
            return;
        }

        const last = history[history.length - 1];

        if (card.title) card.title.textContent = last.title || last.metricId;
        if (card.current) card.current.textContent = last.formatted + (last.unit ? " " + last.unit : "");

        // Calculate Min, Max, Avg for val1
        let min1 = Infinity;
        let max1 = -Infinity;
        let sum1 = 0;
        let count1 = 0;
        for (let i = 0; i < history.length; i++) {
            const h = history[i];
            if (typeof h.val1 === "number") {
                if (h.val1 < min1) min1 = h.val1;
                if (h.val1 > max1) max1 = h.val1;
                sum1 += h.val1;
                count1++;
            }
        }
        const avg1 = count1 > 0 ? (sum1 / count1) : 0;

        const formatVal = (v) => {
            if (last.metricId === "cpu") return v.toFixed(1) + "%";
            if (last.metricId === "heap") {
                if (v >= 1048576) return (v / 1048576).toFixed(1) + " GB";
                return (v / 1024).toFixed(0) + " MB";
            }
            return Number.isInteger(v) ? v : v.toFixed(1);
        };

        if (card.statMin) card.statMin.textContent = count1 > 0 ? formatVal(min1) : "-";
        if (card.statMax) card.statMax.textContent = count1 > 0 ? formatVal(max1) : "-";
        if (card.statAvg) card.statAvg.textContent = count1 > 0 ? formatVal(avg1) : "-";

        // Details breakdown
        const detailsEl = card.details;
        if (detailsEl) {
            detailsEl.textContent = "";
            const frag = document.createDocumentFragment();
            if (last.metricId === "cpu") {
                if (typeof last.data.systemCpu === "number" && last.data.systemCpu >= 0) {
                    this.appendDetailItem(frag, "System", last.data.systemCpu + "%");
                }
                if (last.data.systemLoad !== undefined && last.data.systemLoad >= 0) {
                    this.appendDetailItem(frag, "Load", last.data.systemLoad);
                }
                if (last.data.processors) {
                    this.appendDetailItem(frag, "Cores", last.data.processors);
                }
            } else if (last.metricId === "heap") {
                if (last.data.maxKB) {
                    this.appendDetailItem(frag, "Max", last.data.maxKB);
                }
                if (last.data.usedKB) {
                    this.appendDetailItem(frag, "Used", last.data.usedKB);
                }
            } else if (last.metricId.endsWith("-tp") || last.metricId === "tp") {
                if (last.data.max !== undefined) {
                    this.appendDetailItem(frag, "Max Pool", last.data.max < 0 ? "Unbounded" : last.data.max);
                }
                if (last.data.queued !== undefined) {
                    this.appendDetailItem(frag, "Queued", last.data.queued);
                }
                if (last.data.workerName) {
                    this.appendDetailItem(frag, "Worker", last.data.workerName);
                }
            } else if (last.metricId.startsWith("cp") || last.metricId.endsWith("-cp") || last.metricId === "cp" || last.data.poolName) {
                if (last.data.idle !== undefined) {
                    this.appendDetailItem(frag, "Idle", last.data.idle);
                }
                if (last.data.awaiting !== undefined) {
                    this.appendDetailItem(frag, "Awaiting", last.data.awaiting);
                }
                if (last.data.active !== undefined) {
                    this.appendDetailItem(frag, "Active", last.data.active);
                }
                if (last.data.poolName) {
                    this.appendDetailItem(frag, "Pool", last.data.poolName);
                }
            }
            detailsEl.appendChild(frag);
        }

        // Render Canvas
        const canvas = card.canvas;
        if (!canvas) return;

        const dpr = window.devicePixelRatio || 1;
        const width = canvas.clientWidth || 286;
        const height = 110;
        const targetW = Math.round(width * dpr);
        const targetH = Math.round(height * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
            canvas.width = targetW;
            canvas.height = targetH;
        }

        const ctx = canvas.getContext("2d");
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, width, height);

        // Overall scale calculation
        let chartMin = min1;
        let chartMax = max1;
        if (last.val2 !== null) {
            history.forEach(h => {
                if (typeof h.val2 === "number") {
                    if (h.val2 < chartMin) chartMin = h.val2;
                    if (h.val2 > chartMax) chartMax = h.val2;
                }
            });
        }
        if (last.metricId === "cpu") {
            chartMin = 0;
            chartMax = Math.max(chartMax, 100);
        } else if (chartMax === chartMin) {
            chartMax += 1;
            chartMin = Math.max(0, chartMin - 1);
        }
        const range = chartMax - chartMin || 1;
        const padTop = 14;
        const padBottom = 16;
        const padLeft = 36;
        const padRight = 8;
        const plotW = width - padLeft - padRight;
        const plotH = height - padTop - padBottom;

        // Grid lines (3 horizontal lines)
        const dark = this.isDarkMode();
        const gridColor = dark ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.08)";
        const textColor = dark ? "#94a3b8" : "#64748b";

        ctx.strokeStyle = gridColor;
        ctx.lineWidth = 1;
        ctx.font = "9px tabular-nums, sans-serif";
        ctx.fillStyle = textColor;
        ctx.textAlign = "right";

        for (let i = 0; i <= 2; i++) {
            const y = padTop + (plotH * (i / 2));
            ctx.beginPath();
            ctx.moveTo(padLeft, y);
            ctx.lineTo(width - padRight, y);
            ctx.stroke();

            const gridVal = chartMax - (range * (i / 2));
            ctx.fillText(formatVal(gridVal), padLeft - 4, y + 3);
        }

        if (history.length >= 2) {
            const stepX = plotW / (history.length - 1);

            // Render Secondary line (val2) if present
            if (last.val2 !== null) {
                const p2 = [];
                history.forEach((h, i) => {
                    if (typeof h.val2 === "number") {
                        const x = padLeft + (i * stepX);
                        const normY = (h.val2 - chartMin) / range;
                        const y = padTop + plotH - (normY * plotH);
                        p2.push({ x, y });
                    }
                });
                if (p2.length >= 2) {
                    ctx.save();
                    ctx.setLineDash([3, 3]);
                    ctx.beginPath();
                    p2.forEach((p, idx) => {
                        if (idx === 0) ctx.moveTo(p.x, p.y);
                        else ctx.lineTo(p.x, p.y);
                    });
                    ctx.strokeStyle = "#94a3b8";
                    ctx.lineWidth = 1.2;
                    ctx.stroke();
                    ctx.restore();
                }
            }

            // Render Primary line (val1)
            const p1 = [];
            history.forEach((h, i) => {
                const x = padLeft + (i * stepX);
                const normY = (h.val1 - chartMin) / range;
                const y = padTop + plotH - (normY * plotH);
                p1.push({ x, y });
            });

            // Primary Gradient Fill
            ctx.beginPath();
            ctx.moveTo(p1[0].x, padTop + plotH);
            p1.forEach(p => ctx.lineTo(p.x, p.y));
            ctx.lineTo(p1[p1.length - 1].x, padTop + plotH);
            ctx.closePath();
            const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
            grad.addColorStop(0, "rgba(2, 132, 199, 0.35)");
            grad.addColorStop(1, "rgba(2, 132, 199, 0.0)");
            ctx.fillStyle = grad;
            ctx.fill();

            // Primary Stroke
            ctx.beginPath();
            p1.forEach((p, idx) => {
                if (idx === 0) ctx.moveTo(p.x, p.y);
                else ctx.lineTo(p.x, p.y);
            });
            ctx.strokeStyle = "#0284c7";
            ctx.lineWidth = 1.8;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.stroke();

            // Last Dot
            const lastP = p1[p1.length - 1];
            ctx.beginPath();
            ctx.arc(lastP.x, lastP.y, 2.5, 0, Math.PI * 2);
            ctx.fillStyle = "#0284c7";
            ctx.fill();
        }

        ctx.restore();
    }

    clear() {
        for (const barEl of Array.from(this.expandedBars)) {
            this.collapseBarCharts(barEl);
        }
        this.expandedBars.clear();
        this.expandedCardsByKey.clear();
        if (this.panelResizeObserver) {
            this.panelResizeObserver.disconnect();
            this.panelResizeObserver = null;
        }
        if (this.themeObserver) {
            this.themeObserver.disconnect();
            this.themeObserver = null;
        }
        this.metrics = {};
        this.metricHistories = {};
        this.hideMetricPopover();
        this.popoverCache = null;
    }
}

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
