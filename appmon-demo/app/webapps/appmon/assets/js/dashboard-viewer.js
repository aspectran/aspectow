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
    }

    onNodeLeft(nodeId) {
        if (this.isGroupView && nodeId) {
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
                    const $sessions = $display.find("ul.sessions");
                    $sessions.children(`li[data-node-id='${nodeId}']`).each(function () {
                        const timer = $(this).data("timer");
                        if (timer) clearTimeout(timer);
                        $(this).remove();
                    });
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
                const $sessions = $display.find("ul.sessions");
                $sessions.children("li").each(function () {
                    const timer = $(this).data("timer");
                    if (timer) clearTimeout(timer);
                });
                $sessions.empty();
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
        let timer = $console.data("timer");
        if (timer) {
            clearTimeout(timer);
        }
        timer = setTimeout(() => {
            const el = $console[0];
            if (!el) return;

            // Process Buffered Messages
            const buffer = $console.data("log-buffer");
            if (buffer && buffer.length > 0) {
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
                el.appendChild(fragment);
            }

            // Scroll to bottom if tailing
            if ($console.data("tailing")) {
                el.scrollTop = el.scrollHeight;
            }

            // Truncate old messages
            const divList = el.getElementsByTagName("div");
            if (divList.length > 11000) {
                const removeCount = divList.length - 10000;
                for (let i = 0; i < removeCount; i++) {
                    el.removeChild(divList[0]);
                }
            }
        }, 300);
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
                    if (this.isGroupView && nodeId) {
                        if (!this.activitiesByNode[exporterKey]) {
                            this.activitiesByNode[exporterKey] = {};
                        }
                        this.activitiesByNode[exporterKey][nodeId] = eventData.activities;
                        this.printActivityStatus(exporterKey, this.aggregateActivities(exporterKey));
                    } else {
                        this.printActivityStatus(exporterKey, eventData.activities);
                    }
                }
                if (this.visible) {
                    const $track = this.getDisplay$(exporterKey);
                    if ($track) {
                        const varName = exporterKey.replace(/:/g, '_');
                        if (!this.currentActivityCounts[varName]) {
                            this.currentActivityCounts[varName] = 0;
                            this.printCurrentActivityCount(exporterKey, 0);
                        }
                        this.launchBullet($track, eventData, () => {
                            this.currentActivityCounts[varName]++;
                            this.printCurrentActivityCount(exporterKey, this.currentActivityCounts[varName]);
                        }, () => {
                            if (this.currentActivityCounts[varName] > 0) {
                                this.currentActivityCounts[varName]--;
                            }
                            this.printCurrentActivityCount(exporterKey, this.currentActivityCounts[varName]);
                        });
                    }
                } else {
                    this.printCurrentActivityCount(exporterKey, 0);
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

    launchBullet($track, eventData, onLeaving, onArriving) {
        if (eventData.elapsedTime === undefined || eventData.elapsedTime === null) return;

        // Skip visualization and counting if tab is hidden
        if (document.hidden) return;

        if (onLeaving) onLeaving();

        // Find the painter associated with this track-box
        let painter = null;
        for (let key in this.displays) {
            if (this.displays[key][0] === $track[0]) {
                painter = this.painters[key];
                break;
            }
        }

        if (painter) {
            if (this.activeBulletCount < this.maxBullets) {
                this.activeBulletCount++;
                painter.addBullet(eventData, () => {
                    this.activeBulletCount--;
                    if (onArriving) onArriving();
                });
            } else {
                // Still update counts via timer even if capped
                setTimeout(() => {
                    if (onArriving) onArriving();
                }, eventData.elapsedTime + 900);
            }
        }
    }

    clearBullets() {
        for (let key in this.painters) {
            this.painters[key].clear();
        }
        this.activeBulletCount = 0;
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
        if ($indicator && !$indicator.hasClass("on")) {
            $indicator.addClass("blink on");
            setTimeout(() => {
                $indicator.removeClass("blink on");
            }, 500);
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

    printActivityStatus(exporterKey, activities) {
        const $activityStatus = this.getIndicator$(exporterKey);
        if ($activityStatus) {
            const separator = (activities.errors > 0 ? " / " : (activities.interim > 0 ? "+" : "-"));
            const $interim = $activityStatus.children(".interim");
            $interim.children(".separator").text(separator);
            $interim.children(".total").text(activities.interim > 0 ? activities.interim : "");
            $interim.children(".errors").text(activities.errors > 0 ? activities.errors : "");
            $activityStatus.children(".cumulative").children(".total").text(activities.total);
        }
    }

    resetInterimActivityStatus(exporterKey) {
        const $activityStatus = this.getIndicator$(exporterKey);
        if ($activityStatus) {
            const $interim = $activityStatus.children(".interim");
            $interim.children(".separator").text("");
            $interim.children(".total").text(0);
            $interim.children(".errors").text("");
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
        const $activityStatus = this.getIndicator$(exporterKey);
        if ($activityStatus) {
            $activityStatus.children(".current").children(".total").text(count);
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

    printSessionEventData(nodeId, exporterKey, eventData) {
        const $display = this.getDisplay$(exporterKey);
        if ($display) {
            const $stats = $display.find(".session-stats");
            $stats.find(".numberOfUsers").text(eventData.numberOfUsers || 0);
            $stats.find(".numberOfCreated").text(eventData.numberOfCreated);
            $stats.find(".numberOfExpired").text(eventData.numberOfExpired);
            $stats.find(".numberOfActives").text(eventData.numberOfActives);
            $stats.find(".highestNumberOfActives").text(eventData.highestNumberOfActives);
            $stats.find(".numberOfRejected").text(eventData.numberOfRejected);

            const actives = Number(eventData.numberOfActives) || 0;
            const highest = Number(eventData.highestNumberOfActives) || 0;
            const ratio = highest > 0 ? Math.min(100, Math.round((actives / highest) * 100)) : 0;
            $stats.find(".peak-bar-fill").css("width", ratio + "%");
            $stats.find(".peak-ratio").text(ratio + "%");
            $stats.find(".rejected-item").toggleClass("has-rejected", (Number(eventData.numberOfRejected) || 0) > 0);

            if (eventData.startTime) {
                const $uptime = $display.find(".uptime");
                $uptime.attr("data-start-time", eventData.startTime);
                if (typeof this.onRenderUptime === "function") {
                    this.onRenderUptime($uptime, eventData.startTime);
                }
            }

            const $sessions = $display.find("ul.sessions");

            if (eventData.fullSync) {
                const newSids = (eventData.createdSessions || []).map(s => {
                    const session = (typeof s === "string" ? JSON.parse(s) : s);
                    return session.sessionId;
                });
                $sessions.children("li").each(function () {
                    const $li = $(this);
                    const sid = $li.attr("data-sid") || $li.data("sid");
                    const nid = $li.attr("data-node-id");
                    if ((!nodeId || !nid || String(nid) === String(nodeId)) && !newSids.includes(sid)) {
                        const timer = $li.data("timer");
                        if (timer) clearTimeout(timer);
                        $li.remove();
                    }
                });
            }

            if (eventData.createdSessions) {
                eventData.createdSessions.forEach(session => this.addSession($sessions, typeof session === "string" ? JSON.parse(session) : session, nodeId));
            }
            if (eventData.destroyedSessions) {
                eventData.destroyedSessions.forEach(sessionId => {
                    const nodeSelector = (this.isGroupView && nodeId) ? `[data-node-id='${nodeId}']` : "";
                    $sessions.children(`li[data-sid='${sessionId}']${nodeSelector}`).remove();
                });
            }
            if (eventData.evictedSessions) {
                const nodeSelector = (this.isGroupView && nodeId) ? `[data-node-id='${nodeId}']` : "";
                eventData.evictedSessions.forEach(sessionId => {
                    const $li = $sessions.children(`li[data-sid='${sessionId}']${nodeSelector}`);
                    let timer = $li.data("timer");
                    if (timer) clearTimeout(timer);
                    if ($li.data("temp-resident")) {
                        $li.remove(); // Temp resident session removed immediately upon eviction
                        return;
                    }
                    $li.addClass("inactive");
                    let inactiveInterval = $li.data("inactive-interval") || 0;
                    inactiveInterval = (inactiveInterval <= 0 ? this.tempResidentInactiveSecs : Math.min(inactiveInterval, this.tempResidentInactiveSecs)) * 1000;
                    timer = setTimeout(() => {
                        $li.remove();
                        this.updateActiveUserCount($display);
                        if (this.isGroupView) {
                            this.updateSessionNodeFilterButtons($display);
                        }
                    }, inactiveInterval);
                    $li.data("timer", timer);
                });
            }
            if (eventData.residedSessions) {
                eventData.residedSessions.forEach(session => this.addSession($sessions, typeof session === "string" ? JSON.parse(session) : session, nodeId));
            }
            if (eventData.changedSessions) {
                for (let oldSessionId in eventData.changedSessions) {
                    const session = eventData.changedSessions[oldSessionId];
                    this.changeSessionId($sessions, oldSessionId, typeof session === "string" ? JSON.parse(session) : session, nodeId);
                }
            }
            this.updateActiveUserCount($display);
            if (this.isGroupView) {
                this.updateSessionNodeFilterButtons($display);
            }
        }
    }

    changeSessionId($sessions, oldSessionId, session, nodeId) {
        const nodeSelector = (this.isGroupView && nodeId) ? `[data-node-id='${nodeId}']` : "";
        $sessions.children(`li[data-sid='${oldSessionId}']${nodeSelector}`).each(function () {
            const timer = $(this).data("timer");
            if (timer) clearTimeout(timer);
        }).remove();
        this.addSession($sessions, session, nodeId);
    }

    addSession($sessions, session, nodeId) {
        const nodeSelector = (this.isGroupView && nodeId) ? `[data-node-id='${nodeId}']` : "";
        $sessions.children(`li[data-sid='${session.sessionId}']${nodeSelector}`).each(function () {
            const timer = $(this).data("timer");
            if (timer) clearTimeout(timer);
        }).remove();

        // If promoting a temp-resident session with matching IP, remove previous anonymous card
        if (!session.tempResident && session.ipAddress) {
            $sessions.children(`li[data-temp-resident='true'][data-user-key='i:${session.ipAddress}']${nodeSelector}`).each(function () {
                const timer = $(this).data("timer");
                if (timer) clearTimeout(timer);
            }).remove();
        }

        const $count = $("<div class='count'></div>").text(session.activityCount || 0);
        if (session.activityCount > 0) $count.text(session.activityCount);
        if (session.activityCount > 0 && !session.tempResident || !session.countryCode) $count.addClass("counting");
        if (session.username) $count.addClass("active");

        const $li = $("<li/>")
            .attr("data-sid", session.sessionId)
            .attr("data-inactive-interval", session.inactiveInterval)
            .append($count);

        const userKey = session.username ? ("u:" + session.username) :
            (session.ipAddress ? ("i:" + session.ipAddress) : ("s:" + session.sessionId));
        $li.attr("data-user-key", userKey);

        if (this.isGroupView && nodeId) {
            $li.attr("data-node-id", nodeId);
            const $sessionBox = $sessions.closest(".session-box");
            const appId = $sessionBox.data("app-id");
            const eventId = $sessionBox.data("event-id");
            const key = appId + ":event:" + eventId;
            const currentFilter = this.sessionFilterByDisplay[key];
            if (currentFilter && String(currentFilter) !== String(nodeId)) {
                $li.addClass("filtered-out");
            }
        }

        const inactiveInterval = session.inactiveInterval;
        if (inactiveInterval && inactiveInterval > 0) {
            $li.attr("data-inactive-interval", inactiveInterval);
            const timer = setTimeout(() => {
                $li.remove();
                this.updateActiveUserCount($sessions.closest(".session-box"));
                if (this.isGroupView) {
                    this.updateSessionNodeFilterButtons($sessions.closest(".session-box"));
                }
            }, inactiveInterval * 1000);
            $li.data("timer", timer);
        }

        if (session.tempResident) {
            $li.attr("data-temp-resident", true).addClass("inactive");
        }

        if (session.countryCode) {
            const code = session.countryCode.toLowerCase();
            const countryInfo = (typeof countries !== "undefined" && countries[session.countryCode])
                ? countries[session.countryCode]
                : null;
            $("<img class='flag' alt=''/>")
                .attr("src", this.flagsUrl + code + ".png")
                .attr("alt", session.countryCode)
                .attr("title", countryInfo ? countryInfo.name : session.countryCode)
                .appendTo($li);
        }
        if (session.username) {
            $("<div class='username'/>").text(session.username).appendTo($li);
        }

        const $detail = $("<div class='detail'/>")
            .append($("<p/>").text(session.sessionId))
            .append($("<p/>").text(dayjs.utc(session.createAt).local().format("LLL")));
        if (session.ipAddress) $detail.append($("<p/>").text(session.ipAddress));
        $detail.appendTo($li);

        if (session.tempResident) $li.appendTo($sessions);
        else $li.prependTo($sessions);
    }

    updateActivityCount(nodeId, exporterKey, sessionId, activityCount) {
        if (!sessionId) return;
        const $display = this.getDisplay$(exporterKey);
        if ($display) {
            const nodeSelector = (this.isGroupView && nodeId) ? `[data-node-id='${nodeId}']` : "";
            const $sessions = $display.find("ul.sessions");
            const $li = $sessions.children(`li[data-sid='${sessionId}']${nodeSelector}`);
            if ($li.length === 0) return;
            const $count = $li.children(".count").text(activityCount);
            if (activityCount > 1 && !$count.hasClass("counting")) {
                $count.addClass("counting");
            }
            const inactiveInterval = $li.data("inactive-interval");
            if (inactiveInterval) {
                let timer = $li.data("timer");
                if (timer) clearTimeout(timer);
                timer = setTimeout(() => {
                    $li.remove();
                    this.updateActiveUserCount($display);
                    if (this.isGroupView) {
                        this.updateSessionNodeFilterButtons($display);
                    }
                }, inactiveInterval * 1000);
                $li.data("timer", timer);
            }
        }
    }

    updateStatelessActivity(nodeId, exporterKey, eventData) {
        const clientKey = eventData.clientKey;
        if (!clientKey) return;
        const $display = this.getDisplay$(exporterKey);
        if ($display) {
            const nodeSelector = (this.isGroupView && nodeId) ? `[data-node-id='${nodeId}']` : "";
            const $sessions = $display.find("ul.sessions");
            let $li = $sessions.children(`li[data-sid='${clientKey}']${nodeSelector}`);
            if ($li.length > 0) {
                let currentCount = parseInt($li.children(".count").text().trim(), 10) || 0;
                currentCount++;
                const $count = $li.children(".count").text(currentCount);
                if (currentCount > 1 && !$count.hasClass("counting")) {
                    $count.addClass("counting");
                }
                let timer = $li.data("timer");
                if (timer) clearTimeout(timer);
                timer = setTimeout(() => {
                    $li.remove();
                    this.updateActiveUserCount($display);
                    if (this.isGroupView) {
                        this.updateSessionNodeFilterButtons($display);
                    }
                }, this.tempResidentInactiveSecs * 1000);
                $li.data("timer", timer);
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
                this.addSession($sessions, session, nodeId);
                this.updateActiveUserCount($display);
                if (this.isGroupView) {
                    this.updateSessionNodeFilterButtons($display);
                }
            }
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

    updateSessionNodeFilterButtons($display) {
        if (!this.isGroupView || !$display || !$display.length) return;
        const $sessionBox = $display.hasClass("session-box") ? $display : $display.closest(".session-box");
        if (!$sessionBox.length) return;

        const $filter = $sessionBox.find(".session-node-filter");
        if (!$filter.length) return;

        const $sessions = $sessionBox.find("ul.sessions");
        const nodeCounts = {};
        $sessions.children("li").each(function () {
            const nid = $(this).attr("data-node-id");
            if (nid) {
                nodeCounts[nid] = (nodeCounts[nid] || 0) + 1;
            }
        });

        const appId = $sessionBox.data("app-id") || $sessionBox.attr("data-app-id");
        const eventId = $sessionBox.data("event-id") || $sessionBox.attr("data-event-id");
        const key = appId + ":event:" + eventId;
        const currentFilterNodeId = this.sessionFilterByDisplay[key];

        $filter.children(".btn-node").each(function () {
            const nid = $(this).attr("data-node-id");
            if (!nid) {
                return; // "All" button remains visible
            }
            const count = nodeCounts[nid] || 0;
            if (count > 0) {
                $(this).show();
            } else {
                $(this).hide();
            }
        });

        if (currentFilterNodeId && (!nodeCounts[currentFilterNodeId] || nodeCounts[currentFilterNodeId] <= 0)) {
            $filter.children(".btn-node").removeClass("on");
            $filter.children(".btn-node").filter(function () {
                return !$(this).attr("data-node-id");
            }).addClass("on");
            this.setSessionFilter(appId, eventId, null);
        }
    }

    updateActiveUserCount($display) {
        if (!$display || !$display.length) return;
        const $sessionBox = $display.hasClass("session-box") ? $display : $display.closest(".session-box");
        const $sessions = $sessionBox.find("ul.sessions");
        const userKeys = new Set();
        $sessions.children("li:not(.inactive)").each(function () {
            const ukey = $(this).attr("data-user-key");
            if (ukey) {
                userKeys.add(ukey);
            }
        });
        $sessionBox.find(".numberOfUsers").text(userKeys.size);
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
