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
 * The viewer component for the AppMon dashboard.
 * Responsible for rendering monitoring data, including logs, metrics, and charts.
 *
 * @version 4.5
 * @last-modified 2026-11-25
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
        this.maxBullets = 500;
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
        this.uiFlushFrameId = null;
        this.pendingActivityStatus = {};
        this.dirtyCurrentCounts = new Set();
        this.pendingOverflowArrivals = {};
        this.overflowArrivalTimer = null;
        this.activityStatusDomCache = {};
        this.sessionStateByElement = new WeakMap();
        this.activeSessionStates = new Set();
        this.sessionSweepTimer = null;
        this.pendingSessionMetaDisplays = new Set();
        this.sessionMetaFlushFrameId = null;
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
                    const $display = this.displays[key];
                    const state = this.getSessionDisplayState($display);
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
                    } else {
                        const $sessions = $display.find("ul.sessions");
                        $sessions.children(`li[data-node-id='${nodeId}']`).remove();
                    }
                    this.updateActiveUserCount($display);
                    this.updateSessionNodeFilterButtons($display);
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

    putDisplay$(appId, eventId, $display) {
        const key = appId + ":event:" + eventId;
        this.displays[key] = $display;
        if (eventId === "activity" && $display.hasClass("track-box")) {
            const canvas = $display.find(".traffic-canvas")[0];
            if (canvas) {
                this.painters[key] = new TrafficPainter(canvas);
            }
        }
    }

    putChart$(appId, eventId, $chart) {
        const key = appId + ":data:" + eventId;
        this.charts[key] = new DashboardChart($chart, eventId);
    }

    putConsole$(appId, logId, $console) {
        const key = appId + ":log:" + logId;
        this.consoles[key] = $console;
        this.printInitialGroupLogMessage(key);
    }

    putIndicator$(appId, exporterType, exporterName, $indicator) {
        this.indicators[appId + ":" + exporterType + ":" + exporterName] = $indicator;
    }

    getDisplay$(key) {
        return this.displays[key] || null;
    }

    getChart$(key) {
        return this.charts[key] || null;
    }

    getConsole$(key) {
        return this.consoles[key] || null;
    }

    getIndicator$(key) {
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
                const $display = this.displays[key];
                const state = this.getSessionDisplayState($display);
                if (state) {
                    state.entries.clear();
                    state.tempResidentByIpKey.clear();
                    state.dirtyCountEntries.clear();
                    if (state.sessionsEl) {
                        state.sessionsEl.textContent = "";
                    }
                } else {
                    $display.find("ul.sessions").empty();
                }
                this.updateActiveUserCount($display);
                if (this.isGroupView) {
                    this.updateSessionNodeFilterButtons($display);
                }
                if ($display.hasClass("is-table-view")) {
                    this.renderSessionTable($display);
                }
            }
        }
    }

    refreshConsole($console) {
        if ($console) {
            this.appendToConsole($console);
        } else {
            for (let key in this.consoles) {
                if (!this.consoles[key].data("pause")) {
                    this.appendToConsole(this.consoles[key]);
                }
            }
        }
    }

    clearConsole($console) {
        if ($console) {
            let timer = $console.data("timer");
            if (timer) {
                clearTimeout(timer);
                $console.removeData("timer");
            }
            $console.removeData("log-buffer");
            let prevTimer = $console.data("prev-timer");
            if (prevTimer) {
                clearTimeout(prevTimer);
                $console.removeData("prev-timer");
            }
            $console.removeData("log-prev-buffer");
            $console.removeData("prev-anchor");
            $console.empty();
            if (this.isGroupView) {
                for (let key in this.consoles) {
                    if (this.consoles[key][0] === $console[0]) {
                        this.printInitialGroupLogMessage(key);
                        break;
                    }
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
                const $chartBox = dashboardChart.$container.closest(".chart-box");
                const $overlay = $chartBox.find(".loading-overlay");
                if (isLoading) {
                    $overlay.css("display", "flex");
                } else {
                    $overlay.hide();
                }
            }
        }
    }

    printInitialGroupLogMessage(key) {
        if (this.isGroupView) {
            this.printMessage("Listening for live log events from all cluster nodes...", key);
        }
    }

    printMessage(message, consoleName) {
        if (consoleName) {
            const $console = this.getConsole$(consoleName);
            if ($console) {
                let buffer = $console.data("log-buffer");
                if (!buffer) {
                    buffer = [];
                    $console.data("log-buffer", buffer);
                }
                buffer.push({ html: message, className: "event ellipses" });
                this.appendToConsole($console);
            }
        } else {
            for (let key in this.consoles) {
                this.printMessage(message, key);
            }
        }
    }

    printErrorMessage(message, consoleName) {
        if (consoleName || !Object.keys(this.consoles).length) {
            const $console = this.getConsole$(consoleName);
            if ($console) {
                let buffer = $console.data("log-buffer");
                if (!buffer) {
                    buffer = [];
                    $console.data("log-buffer", buffer);
                }
                buffer.push({ html: message, className: "event error" });
                this.appendToConsole($console);
            }
        } else {
            for (let key in this.consoles) {
                this.printErrorMessage(message, key);
            }
        }
    }

    prepareToLoadPrevious($console) {
        if (!$console) return 0;
        const loadedLines = $console.children("div:not(.event)").length;

        if ($console.data("tailing")) {
            $console.data("tailing", false);
            const $consoleBox = $console.closest(".console-box");
            const $tailingSwitch = $consoleBox.find(".tailing-switch");
            $consoleBox.find(".tailing-status").removeClass("on");
            $tailingSwitch.attr("title", $tailingSwitch.data("title-off"));
        }

        const el = $console[0];
        if (el && el.firstChild) {
            $console.data("prev-anchor", el.firstChild);
        } else {
            $console.removeData("prev-anchor");
        }

        return loadedLines;
    }

    appendToConsole($console) {
        if (!$console) return;
        if ($console.data("timer")) {
            return;
        }
        const timer = setTimeout(() => {
            $console.removeData("timer");
            const el = $console[0];
            if (!el) return;

            // Process Buffered Messages
            const buffer = $console.data("log-buffer");
            if (buffer && buffer.length > 0) {
                if (buffer.length > 10000) {
                    buffer.splice(0, buffer.length - 10000);
                }
                const fragment = document.createDocumentFragment();
                for (let i = 0; i < buffer.length; i++) {
                    const item = buffer[i];
                    const div = document.createElement("div");
                    if (typeof item === "string") {
                        div.textContent = item;
                    } else {
                        if (item.html) div.innerHTML = item.html;
                        else div.textContent = item.text;
                        if (item.className) div.className = item.className;
                    }
                    fragment.appendChild(div);
                }
                buffer.length = 0;
                el.appendChild(fragment);
            }

            // Scroll to bottom if tailing
            if ($console.data("tailing")) {
                el.scrollTop = el.scrollHeight;
            }

            // Truncate old messages
            if (el.childElementCount > 11000) {
                while (el.childElementCount > 10000 && el.firstElementChild) {
                    el.removeChild(el.firstElementChild);
                }
            }
        }, 200);
        $console.data("timer", timer);
    }

    prependToConsole($console, noAnchoring) {
        if (!$console) return;
        let timer = $console.data("prev-timer");
        if (timer) {
            clearTimeout(timer);
        }
        timer = setTimeout(() => {
            requestAnimationFrame(() => {
                const el = $console[0];
                if (!el) return;

                const buffer = $console.data("log-prev-buffer");
                if (buffer && buffer.length > 0) {
                    const oldScrollHeight = el.scrollHeight;
                    const oldScrollTop = el.scrollTop;

                    const fragment = document.createDocumentFragment();
                    while (buffer.length > 0) {
                        const item = buffer.shift();
                        const div = document.createElement("div");
                        if (typeof item === "string") {
                            div.textContent = item;
                        } else {
                            if (item.html) div.innerHTML = item.html;
                            else div.textContent = item.text;
                            if (item.className) div.className = item.className;
                        }
                        fragment.appendChild(div);
                    }

                    if (noAnchoring) {
                        el.prepend(fragment);
                        el.scrollTop = 0;
                        $console.removeData("prev-anchor");
                    } else {
                        const anchor = $console.data("prev-anchor");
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
        $console.data("prev-timer", timer);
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
        if (exporterType.includes("/")) {
            const parts = exporterType.split("/");
            exporterType = parts[0];
            subType = parts[1];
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
                    this.processEventData(nodeId, appId, exporterType, exporterName, exporterKey, eventData);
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
        const $console = this.getConsole$(exporterKey);
        if ($console) {
            const formatLine = (line) => {
                if (this.isGroupView && nodeId) {
                    const safeNodeId = String(nodeId).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
                    const safeLine = String(line).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
                    return { html: `<span class="node-badge" title="${safeNodeId}">${safeNodeId}</span>` + safeLine };
                }
                return line;
            };

            if (subType === "p") {
                if (messageContent) {
                    const lines = messageContent.split("\n");
                    let prevBuffer = $console.data("log-prev-buffer");
                    if (!prevBuffer) {
                        prevBuffer = [];
                        $console.data("log-prev-buffer", prevBuffer);
                    }
                    for (let i = 0; i < lines.length; i++) {
                        prevBuffer.push(formatLine(lines[i]));
                    }
                    this.prependToConsole($console);
                } else {
                    let prevBuffer = $console.data("log-prev-buffer");
                    if (!prevBuffer) {
                        prevBuffer = [];
                        $console.data("log-prev-buffer", prevBuffer);
                    }
                    const msg = (this.isGroupView && nodeId ? `[${nodeId}] ` : "") + "No more logs to load.";
                    prevBuffer.push({ html: msg, className: "event ellipses" });
                    this.prependToConsole($console, true);
                    $console.closest(".console-box").find(".load-previous").hide();
                }
            } else if (!$console.data("pause")) {
                let buffer = $console.data("log-buffer");
                if (!buffer) {
                    buffer = [];
                    $console.data("log-buffer", buffer);
                }
                if (messageContent.includes("\n")) {
                    const lines = messageContent.split("\n");
                    for (let i = 0; i < lines.length; i++) {
                        buffer.push(formatLine(lines[i]));
                    }
                } else {
                    buffer.push(formatLine(messageContent));
                }
                this.appendToConsole($console);
            }
        }
    }

    processEventData(nodeId, appId, exporterType, eventId, exporterKey, eventData) {
        switch (eventId) {
            case "activity":
                this.indicate(nodeId, appId, exporterType, eventId);
                if (eventData.activities) {
                    let activities = eventData.activities;
                    if (this.isGroupView && nodeId) {
                        if (!this.activitiesByNode[exporterKey]) {
                            this.activitiesByNode[exporterKey] = {};
                        }
                        this.activitiesByNode[exporterKey][nodeId] = activities;
                        activities = this.aggregateActivities(exporterKey);
                    }
                    this.pendingActivityStatus[exporterKey] = activities;
                    this.scheduleUiFlush();
                }
                if (this.visible) {
                    const $track = this.getDisplay$(exporterKey);
                    if ($track) {
                        const varName = exporterKey.replace(/:/g, '_');
                        if (this.currentActivityCounts[varName] === undefined) {
                            this.currentActivityCounts[varName] = 0;
                            this.dirtyCurrentCounts.add(exporterKey);
                            this.scheduleUiFlush();
                        }
                        this.launchBullet($track, eventData, () => {
                            this.currentActivityCounts[varName]++;
                            this.dirtyCurrentCounts.add(exporterKey);
                            this.scheduleUiFlush();
                        }, (delta = 1) => {
                            const curr = this.currentActivityCounts[varName] || 0;
                            this.currentActivityCounts[varName] = curr > delta ? (curr - delta) : 0;
                            this.dirtyCurrentCounts.add(exporterKey);
                            this.scheduleUiFlush();
                        }, exporterKey);
                    }
                } else {
                    const varName = exporterKey.replace(/:/g, '_');
                    if (this.currentActivityCounts[varName]) {
                        this.currentActivityCounts[varName] = 0;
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
        for (const key in this.pendingActivityStatus) {
            const activities = this.pendingActivityStatus[key];
            delete this.pendingActivityStatus[key];
            if (activities) {
                this.printActivityStatus(key, activities);
            }
        }
        if (this.dirtyCurrentCounts.size > 0) {
            this.dirtyCurrentCounts.forEach((key) => {
                const varName = key.replace(/:/g, '_');
                const count = this.visible ? (this.currentActivityCounts[varName] || 0) : 0;
                this.printCurrentActivityCount(key, count);
            });
            this.dirtyCurrentCounts.clear();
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

    launchBullet($track, eventData, onLeaving, onArriving, exporterKey = null) {
        if (eventData.elapsedTime === undefined || eventData.elapsedTime === null) return;

        // Skip visualization and counting if tab is hidden
        if (document.hidden) return;

        // Find the painter associated with this track-box
        let painterKey = exporterKey;
        let painter = painterKey ? this.painters[painterKey] : null;
        if (!painter) {
            for (let key in this.displays) {
                if (this.displays[key][0] === $track[0]) {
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
        for (const varName in this.currentActivityCounts) {
            this.currentActivityCounts[varName] = 0;
        }
        for (const key in this.indicators) {
            if (key.includes(":event:activity")) {
                this.dirtyCurrentCounts.add(key);
            }
        }
        this.scheduleUiFlush();
    }

    indicate(nodeId, appId, exporterType, exporterName) {
        this.blink(this.getIndicator$("group:event:"));
        this.blink(this.getIndicator$("node:event:" + nodeId));
        if (this.visible) {
            this.blink(this.getIndicator$("app:event:" + appId));
            if (exporterType === "log") {
                this.blink(this.getIndicator$(appId + ":log:" + exporterName));
            }
        }
    }

    blink($indicator) {
        if ($indicator && $indicator.length) {
            const el = $indicator[0];
            if (!el.classList.contains("on")) {
                el.classList.add("blink", "on");
                setTimeout(() => {
                    el.classList.remove("blink", "on");
                }, 500);
            }
        }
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
        const $activityStatus = this.getIndicator$(exporterKey);
        if (!$activityStatus || !$activityStatus.length) return null;
        const root = $activityStatus[0];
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
        if (this.sampleInterval) {
            const $activityStatus = this.getIndicator$(exporterKey);
            if ($activityStatus) {
                const $samplingTimerBar = $activityStatus.children(".sampling-timer-bar");
                const $samplingTimerStatus = $activityStatus.children(".sampling-timer-status");
                if ($samplingTimerBar.length) {
                    const now = Date.now();
                    const lastReset = $samplingTimerBar.data("last-reset") || 0;
                    if (now - lastReset < 1000) {
                        return;
                    }
                    $samplingTimerBar.data("last-reset", now);

                    let timer = $samplingTimerBar.data("timer");
                    if (timer) {
                        clearInterval(timer);
                        $samplingTimerBar.removeData("timer");
                    }
                    $samplingTimerBar.stop(true, false);
                    let second = (dayjs().minute() * 60 + dayjs().second()) % this.sampleInterval;
                    $samplingTimerBar.animate({ height: 0 }, 600);
                    $samplingTimerBar.animate({ height: (second++ / this.sampleInterval * 100).toFixed(2) + "%" }, 400);
                    $samplingTimerStatus.text(second + "/" + this.sampleInterval);
                    timer = setInterval(() => {
                        if (!this.enable) {
                            clearInterval(timer);
                            $samplingTimerBar.removeData("timer");
                            return;
                        }
                        const percent = second++ / this.sampleInterval * 100;
                        $samplingTimerBar.css("height", percent.toFixed(2) + "%");
                        $samplingTimerStatus.text(second + "/" + this.sampleInterval);
                        if (second > this.sampleInterval) second = 0;
                        else if (second % 10 === 0) {
                            second = (dayjs().minute() * 60 + dayjs().second()) % this.sampleInterval;
                        }
                    }, 1000);
                    $samplingTimerBar.data("timer", timer);
                }
            }
        }
    }

    resetAllInterimTimers() {
        for (let key in this.indicators) {
            const $activityStatus = this.getIndicator$(key);
            if ($activityStatus.hasClass("activity-status")) {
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

    getSessionDisplayState($display) {
        if (!$display || !$display.length) return null;
        const $sessionBox = $display.hasClass("session-box") ? $display : $display.closest(".session-box");
        if (!$sessionBox.length) return null;
        const boxEl = $sessionBox[0];
        let state = this.sessionStateByElement.get(boxEl);
        if (!state) {
            const sessionsEl = boxEl.querySelector("ul.sessions");
            const statsEl = boxEl.querySelector(".session-stats");
            const uptimeEl = boxEl.querySelector(".uptime");
            state = {
                $display: $sessionBox,
                boxEl,
                sessionsEl,
                $sessions: sessionsEl ? $(sessionsEl) : $(),
                appId: $sessionBox.data("app-id") || $sessionBox.attr("data-app-id"),
                eventId: $sessionBox.data("event-id") || $sessionBox.attr("data-event-id"),
                stats: statsEl ? {
                    numberOfUsersEl: statsEl.querySelector(".numberOfUsers"),
                    numberOfCreatedEl: statsEl.querySelector(".numberOfCreated"),
                    numberOfExpiredEl: statsEl.querySelector(".numberOfExpired"),
                    numberOfActivesEl: statsEl.querySelector(".numberOfActives"),
                    highestNumberOfActivesEl: statsEl.querySelector(".highestNumberOfActives"),
                    numberOfRejectedEl: statsEl.querySelector(".numberOfRejected"),
                    peakBarFillEl: statsEl.querySelector(".peak-bar-fill"),
                    peakRatioEl: statsEl.querySelector(".peak-ratio"),
                    rejectedItemEl: statsEl.querySelector(".rejected-item")
                } : null,
                uptimeEl,
                $uptime: uptimeEl ? $(uptimeEl) : null,
                filterEl: boxEl.querySelector(".session-node-filter"),
                entries: new Map(),
                tempResidentByIpKey: new Map(),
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
            for (const entry of state.entries.values()) {
                if (entry.tempResident) {
                    victim = entry;
                    break;
                }
            }
            if (!victim) return false;
        } else {
            let inactiveCandidate = null;
            let oldestCandidate = null;
            for (const entry of state.entries.values()) {
                if (!oldestCandidate) oldestCandidate = entry;
                if (entry.tempResident) {
                    victim = entry;
                    break;
                }
                if (!inactiveCandidate && entry.inactive) {
                    inactiveCandidate = entry;
                }
            }
            if (!victim) victim = inactiveCandidate || oldestCandidate;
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
                this.scheduleSessionMetaUpdate(state.$display);
            }
        }
        if (!hasPendingExpirations && this.sessionSweepTimer) {
            clearInterval(this.sessionSweepTimer);
            this.sessionSweepTimer = null;
        }
    }

    scheduleSessionMetaUpdate($display) {
        if (!$display || !$display.length) return;
        this.pendingSessionMetaDisplays.add($display);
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
        const $display = this.getDisplay$(exporterKey);
        if (!$display) return;
        const state = this.getSessionDisplayState($display);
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
            if (s.highestNumberOfActivesEl && last.highestNumberOfActives !== highestText) {
                last.highestNumberOfActives = highestText;
                s.highestNumberOfActivesEl.textContent = highestText;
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

        if (eventData.startTime && state.$uptime) {
            state.uptimeEl.setAttribute("data-start-time", eventData.startTime);
            if (typeof this.onRenderUptime === "function") {
                this.onRenderUptime(state.$uptime, eventData.startTime);
            }
        }

        const $sessions = state.$sessions;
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
            this.addSessionsBatch($sessions, parsedCreated, nodeId, state);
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
                entry.li.classList.add("inactive");
                const rawInterval = entry.inactiveInterval || 0;
                const inactiveMs = (rawInterval <= 0 ? this.tempResidentInactiveSecs : Math.min(rawInterval, this.tempResidentInactiveSecs)) * 1000;
                entry.expiresAt = now + inactiveMs;
                this.ensureSessionSweepTimer();
            }
        }

        if (eventData.residedSessions && eventData.residedSessions.length > 0) {
            const parsedResided = eventData.residedSessions.map(s => (typeof s === "string" ? JSON.parse(s) : s));
            this.addSessionsBatch($sessions, parsedResided, nodeId, state);
        }

        if (eventData.changedSessions) {
            for (let oldSessionId in eventData.changedSessions) {
                const session = eventData.changedSessions[oldSessionId];
                this.changeSessionId($sessions, oldSessionId, typeof session === "string" ? JSON.parse(session) : session, nodeId);
            }
        }

        this.scheduleSessionMetaUpdate($display);
    }

    addSessionsBatch($sessions, sessions, nodeId, state) {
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
            this.addSession($sessions, sessionsToAdd[i], nodeId, insertBatches, state);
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

    changeSessionId($sessions, oldSessionId, session, nodeId) {
        const state = this.getSessionDisplayState($sessions.closest(".session-box"));
        if (state) {
            const oldEntry = this.getSessionEntry(state, nodeId, oldSessionId);
            if (oldEntry) {
                this.removeSessionEntry(state, oldEntry);
            }
        } else {
            const nodeSelector = (this.isGroupView && nodeId) ? `[data-node-id='${nodeId}']` : "";
            $sessions.children(`li[data-sid='${oldSessionId}']${nodeSelector}`).remove();
        }
        this.addSession($sessions, session, nodeId, null, state);
    }

    addSession($sessions, session, nodeId, insertBatches = null, cachedState = null) {
        const state = cachedState || this.getSessionDisplayState($sessions.closest(".session-box"));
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

        if (session.countryCode) {
            const code = session.countryCode.toLowerCase();
            const countryInfo = (typeof countries !== "undefined" && countries[session.countryCode])
                ? countries[session.countryCode]
                : null;
            const img = document.createElement("img");
            img.className = "flag";
            img.src = this.flagsUrl + code + ".png";
            img.alt = session.countryCode;
            img.title = countryInfo ? countryInfo.name : session.countryCode;
            li.appendChild(img);
        }

        if (session.username) {
            const usernameEl = document.createElement("div");
            usernameEl.className = "username";
            usernameEl.textContent = session.username;
            li.appendChild(usernameEl);
        }

        const detailEl = document.createElement("div");
        detailEl.className = "detail";
        const pSid = document.createElement("p");
        pSid.textContent = session.sessionId;
        detailEl.appendChild(pSid);
        const pDate = document.createElement("p");
        pDate.textContent = dayjs.utc(session.createAt).local().format("LLL");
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
        const $display = this.getDisplay$(exporterKey);
        if (!$display) return;
        const state = this.getSessionDisplayState($display);
        if (!state || !state.sessionsEl) return;

        const entry = this.getSessionEntry(state, nodeId, sessionId);
        if (!entry) return;

        const count = activityCount || 0;
        if (entry.activityCount !== count) {
            entry.activityCount = count;
            state.dirtyCountEntries.add(entry);
            this.scheduleUiFlush();
        }

        state.entries.delete(entry.key);
        state.entries.set(entry.key, entry);
        if (entry.inactiveInterval > 0) {
            entry.expiresAt = Date.now() + entry.inactiveInterval * 1000;
            this.ensureSessionSweepTimer();
        }
    }

    updateStatelessActivity(nodeId, exporterKey, eventData) {
        const clientKey = eventData.clientKey;
        if (!clientKey) return;
        const $display = this.getDisplay$(exporterKey);
        if (!$display) return;
        const state = this.getSessionDisplayState($display);
        if (!state || !state.sessionsEl) return;

        const entry = this.getSessionEntry(state, nodeId, clientKey);
        if (entry) {
            entry.activityCount = (entry.activityCount || 0) + 1;
            state.dirtyCountEntries.add(entry);
            state.entries.delete(entry.key);
            state.entries.set(entry.key, entry);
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
            this.addSession(state.$sessions, session, nodeId, null, state);
            this.scheduleSessionMetaUpdate($display);
        }
    }

    setSessionFilter(appId, eventId, nodeId) {
        const key = appId + ":event:" + eventId;
        this.sessionFilterByDisplay[key] = nodeId || null;
        const $display = this.getDisplay$(key);
        if ($display) {
            this.applySessionFilter($display, nodeId || null);
        }
    }

    applySessionFilter($display, targetNodeId) {
        const state = this.getSessionDisplayState($display);
        if (state && state.sessionsEl) {
            const target = targetNodeId ? String(targetNodeId) : null;
            const children = state.sessionsEl.children;
            for (let i = 0; i < children.length; i++) {
                const li = children[i];
                if (!target) {
                    li.classList.remove("filtered-out");
                } else {
                    const nid = li.getAttribute("data-node-id");
                    li.classList.toggle("filtered-out", String(nid) !== target);
                }
            }
        } else {
            const $sessions = $display.find("ul.sessions");
            if (!targetNodeId) {
                $sessions.children("li").removeClass("filtered-out");
            } else {
                $sessions.children("li").each(function () {
                    const nid = $(this).attr("data-node-id");
                    $(this).toggleClass("filtered-out", String(nid) !== String(targetNodeId));
                });
            }
        }
    }

    updateSessionNodeFilterButtons($display) {
        if (!this.isGroupView || !$display || !$display.length) return;
        const state = this.getSessionDisplayState($display);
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
                if (count > 0) {
                    $(btn).show();
                } else {
                    $(btn).hide();
                }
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

    updateActiveUserCount($display) {
        if (!$display || !$display.length) return;
        const state = this.getSessionDisplayState($display);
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
                state.$display.find(".numberOfUsers").text(userKeys.size);
            }
        }
    }

    toggleSessionTableView($sessionBox) {
        if (!$sessionBox || !$sessionBox.length) return;
        const $tableWrap = $sessionBox.find(".session-table-wrap");
        if ($tableWrap.length && $tableWrap.is(":visible")) {
            this.closeSessionTableView($sessionBox);
        } else {
            this.openSessionTableView($sessionBox);
        }
    }

    openSessionTableView($sessionBox) {
        if (!$sessionBox || !$sessionBox.length) return;
        $sessionBox.addClass("is-table-view");
        $sessionBox.find(".stat-card.stat-users, .stat-card:has(.numberOfUsers)").addClass("active");
        this.renderSessionTable($sessionBox);
    }

    closeSessionTableView($sessionBox) {
        if (!$sessionBox || !$sessionBox.length) return;
        $sessionBox.removeClass("is-table-view");
        $sessionBox.find(".stat-card.stat-users, .stat-card:has(.numberOfUsers)").removeClass("active");
        $sessionBox.find(".session-table-wrap").remove();
    }

    renderSessionTable($sessionBox) {
        if (!$sessionBox || !$sessionBox.length) return;
        const $ground = $sessionBox.find(".ground-panel");
        if (!$ground.length) return;

        let $tableWrap = $ground.find(".session-table-wrap").show();
        if (!$tableWrap.length) {
            $tableWrap = $('<div class="session-table-wrap"></div>').appendTo($ground);
        }

        const $sessions = $sessionBox.find("ul.sessions");
        const sessionList = [];
        const isGroup = this.isGroupView;

        $sessions.children("li").each(function () {
            const $li = $(this);
            if ($li.hasClass("filtered-out")) return;

            const sid = $li.attr("data-sid") || $li.data("sid") || "";
            const userKey = $li.attr("data-user-key") || "";
            const nodeId = $li.attr("data-node-id") || "";
            const inactive = $li.hasClass("inactive");
            const count = $li.children(".count").text().trim() || "0";

            const $flag = $li.children("img.flag");
            const flagSrc = $flag.attr("src") || "";
            const countryCode = $flag.attr("alt") || "";
            const countryName = $flag.attr("title") || "";

            const username = $li.children(".username").text().trim();

            const $details = $li.children(".detail").children("p");
            const createdAt = $details.eq(1).text().trim();
            const ipAddress = $details.eq(2).text().trim();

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
        });

        // Unique active users count
        const uniqueUserKeys = new Set();
        sessionList.forEach(s => {
            if (!s.inactive && s.userKey) {
                uniqueUserKeys.add(s.userKey);
            }
        });
        const activeUsersCount = uniqueUserKeys.size;

        let html = '';
        html += '<div class="session-table-header">';
        html += '  <div class="table-title">';
        html += '    <i class="bi bi-people-fill me-1"></i> Active Users';
        html += `    <span class="badge rounded-pill session-table-count ms-1" title="Unique Active Users">${activeUsersCount}</span>`;
        html += `    <span class="total-sessions ms-2" style="font-size: 0.75rem; font-weight: normal; opacity: 0.85;">(${sessionList.length} session${sessionList.length === 1 ? '' : 's'})</span>`;
        html += '  </div>';
        html += '  <div class="table-actions">';
        html += '    <button type="button" class="btn btn-refresh-table bi bi-arrow-clockwise" title="Refresh"></button>';
        html += '    <button type="button" class="btn btn-close-table bi bi-x-lg" title="Close table view"></button>';
        html += '  </div>';
        html += '</div>';

        html += '<div class="session-table-body">';
        if (sessionList.length === 0) {
            html += '<div class="text-muted p-4 text-center">No active users</div>';
        } else {
            html += '<table class="table table-sm table-striped table-hover">';
            html += '  <thead><tr>';
            if (isGroup) {
                html += '    <th class="col-node">Node</th>';
            }
            html += '    <th class="col-country">Country</th>';
            html += '    <th class="col-user">User</th>';
            html += '    <th class="col-ip">IP Address</th>';
            html += '    <th class="col-sid">Session ID</th>';
            html += '    <th class="text-end col-activities">Activities</th>';
            html += '    <th class="col-created">Created Time</th>';
            html += '  </tr></thead>';
            html += '  <tbody>';

            sessionList.forEach(s => {
                const rowClass = s.inactive ? ' class="session-inactive text-muted"' : '';
                html += `<tr${rowClass}>`;
                if (isGroup) {
                    html += `<td><span class="badge text-bg-secondary">${this.escapeHtml(s.nodeId || "-")}</span></td>`;
                }
                // Country
                html += '<td>';
                if (s.flagSrc) {
                    html += `<span class="flag-wrap" title="${this.escapeHtml(s.countryName)}"><img class="flag" src="${this.escapeHtml(s.flagSrc)}" alt="${this.escapeHtml(s.countryCode)}"> <span class="country-code">${this.escapeHtml(s.countryCode)}</span></span>`;
                } else {
                    html += '-';
                }
                html += '</td>';
                // User
                html += '<td>';
                if (s.username) {
                    html += `<span class="fw-semibold">${this.escapeHtml(s.username)}</span>`;
                } else {
                    html += '<span class="text-muted fst-italic">Anonymous</span>';
                }
                html += '</td>';
                // IP Address
                html += `<td>${s.ipAddress ? this.escapeHtml(s.ipAddress) : "-"}</td>`;
                // Session ID
                html += `<td><code class="session-id" title="${this.escapeHtml(s.sid)}">${this.escapeHtml(s.sid)}</code></td>`;
                // Activities
                html += `<td class="text-end"><span class="fw-bold">${s.count}</span></td>`;
                // Created Time
                html += `<td>${s.createdAt ? this.escapeHtml(s.createdAt) : "-"}</td>`;
                html += '</tr>';
            });

            html += '  </tbody>';
            html += '</table>';
        }
        html += '</div>';

        $tableWrap.html(html);

        $tableWrap.find(".btn-close-table").off("click").on("click", (e) => {
            e.stopPropagation();
            this.closeSessionTableView($sessionBox);
        });

        $tableWrap.find(".btn-refresh-table").off("click").on("click", (e) => {
            e.stopPropagation();
            this.renderSessionTable($sessionBox);
        });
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
        const actChart = this.getChart$(appId + ":data:activity");
        const sesChart = this.getChart$(appId + ":data:session");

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
                this.pruneDataPoints(merged.activity.labels, merged.activity.data1, merged.activity.data2, actChart.$container);
                this.pruneDataPoints(merged.session.labels, merged.session.data1, merged.session.data2, sesChart.$container);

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
            this.pruneDataPoints(labels, data1, data2, actChart.$container);
            actChart.draw(rawAct.dateUnit, labels, data1, data2);
            actChart.dateOffset = rawAct.dateOffset;
            actChart.period = null;
        }
        if (rawSes && sesChart) {
            sesChart.ensureCanvas();
            const labels = [...rawSes.chartData.labels];
            const data1 = [...rawSes.chartData.data1];
            const data2 = [...rawSes.chartData.data2];
            this.pruneDataPoints(labels, data1, data2, sesChart.$container);
            sesChart.draw(rawSes.dateUnit, labels, data1, data2);
            sesChart.dateOffset = rawSes.dateOffset;
            sesChart.period = null;
        }
    }

    processChartData(nodeId, appId, exporterType, eventId, exporterKey, chartData) {
        const dashboardChart = this.getChart$(exporterKey);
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
                        this.printActivityStatus(key, this.aggregateActivities(key));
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
                this.pruneDataPoints(labels, data1, data2, dashboardChart.$container);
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
                        dashboardChart.$container
                    );
                    dashboardChart.requestUpdate();
                }
                if (eventId === "activity") {
                    if (diff.isFirstForLabel) {
                        const key = appId + ":event:" + eventId;
                        this.resetInterimTimer(key);
                    }
                    const otherChart = this.getChart$(appId + ":data:session");
                    if (otherChart && otherChart.isDrawn()) {
                        const otherLabels = otherChart.getLabels();
                        if (otherLabels && !otherLabels.includes(label)) {
                            otherChart.applyRollup(label, 0, 0, this.isGroupView, dateUnit);
                            this.pruneDataPoints(
                                otherChart.getLabels(),
                                otherChart.getDataset(0),
                                otherChart.getDataset(1),
                                otherChart.$container
                            );
                            otherChart.requestUpdate();
                        }
                    }
                } else if (eventId === "session") {
                    const otherChart = this.getChart$(appId + ":data:activity");
                    if (otherChart && otherChart.isDrawn()) {
                        const otherLabels = otherChart.getLabels();
                        if (otherLabels && !otherLabels.includes(label)) {
                            otherChart.applyRollup(label, 0, 0, this.isGroupView, dateUnit);
                            this.pruneDataPoints(
                                otherChart.getLabels(),
                                otherChart.getDataset(0),
                                otherChart.getDataset(1),
                                otherChart.$container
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

    pruneDataPoints(labels, data1, data2, $container) {
        if (this.cachedCanvasWidth === 0) {
            let w = 0;
            if ($container) {
                w = $container.children("canvas").width();
                if (w === 0) w = $container.width();
            }
            if (w === 0) {
                for (let key in this.charts) {
                    const dashboardChart = this.charts[key];
                    if (dashboardChart) {
                        w = dashboardChart.$container.children("canvas").width();
                        if (w === 0) w = dashboardChart.$container.width();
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
        this.pendingActivityStatus = {};
        this.dirtyCurrentCounts.clear();
        this.pendingOverflowArrivals = {};
        this.pendingSessionMetaDisplays.clear();
        this.activityStatusDomCache = {};
        this.activeSessionStates.clear();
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
