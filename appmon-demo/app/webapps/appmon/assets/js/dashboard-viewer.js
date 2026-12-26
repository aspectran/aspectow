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

        const req = t.request || {};
        const headerLines = [];
        if (req.name) {
            const reqText = [req.method, req.name].filter(Boolean).join(" ");
            const reqRow = document.createElement("div");
            reqRow.className = "sql-detail-meta-row";
            const labelEl = document.createElement("span");
            labelEl.className = "sql-detail-label";
            labelEl.textContent = "request";
            const valEl = document.createElement("span");
            valEl.className = "sql-detail-value";
            valEl.textContent = reqText;
            reqRow.appendChild(labelEl);
            reqRow.appendChild(valEl);
            reqRow.title = "Request: " + reqText;
            headerLines.push(reqRow);

            if (req.translet && req.translet !== req.name) {
                const transletRow = document.createElement("div");
                transletRow.className = "sql-detail-meta-row";
                const tLabelEl = document.createElement("span");
                tLabelEl.className = "sql-detail-label";
                tLabelEl.textContent = "translet";
                const tValEl = document.createElement("span");
                tValEl.className = "sql-detail-value";
                tValEl.textContent = req.translet;
                transletRow.appendChild(tLabelEl);
                transletRow.appendChild(tValEl);
                transletRow.title = "Translet: " + req.translet;
                headerLines.push(transletRow);
            }
        } else if (req.translet) {
            const transletRow = document.createElement("div");
            transletRow.className = "sql-detail-meta-row";
            const tLabelEl = document.createElement("span");
            tLabelEl.className = "sql-detail-label";
            tLabelEl.textContent = "translet";
            const tValEl = document.createElement("span");
            tValEl.className = "sql-detail-value";
            tValEl.textContent = req.translet;
            transletRow.appendChild(tLabelEl);
            transletRow.appendChild(tValEl);
            transletRow.title = "Translet: " + req.translet;
            headerLines.push(transletRow);
        }

        const metaLeft = document.createElement("div");
        metaLeft.className = "sql-trace-detail-meta";

        if (t.thread) {
            const threadEl = document.createElement("span");
            threadEl.className = "sql-detail-meta-item";
            const labelEl = document.createElement("span");
            labelEl.className = "sql-detail-label";
            labelEl.textContent = "thread";
            const valEl = document.createElement("span");
            valEl.className = "sql-detail-value";
            valEl.textContent = t.thread;
            threadEl.appendChild(labelEl);
            threadEl.appendChild(valEl);
            threadEl.title = "Thread: " + t.thread;
            metaLeft.appendChild(threadEl);
        }

        const metaRight = document.createElement("div");
        metaRight.className = "sql-trace-detail-stats";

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
            metaRight.appendChild(item);
        }

        if (sql.maxMs !== undefined && sql.maxMs !== null) {
            const maxEl = document.createElement("span");
            maxEl.className = "sql-detail-stat";
            maxEl.textContent = "max " + sql.maxMs + "ms";
            metaRight.appendChild(maxEl);
        }
        if (sql.slow > 0) {
            const slowEl = document.createElement("span");
            slowEl.className = "sql-detail-stat is-warn";
            slowEl.textContent = "slow " + sql.slow;
            metaRight.appendChild(slowEl);
        }
        if (sql.failed > 0) {
            const failEl = document.createElement("span");
            failEl.className = "sql-detail-stat is-error";
            failEl.textContent = "failed " + sql.failed;
            metaRight.appendChild(failEl);
        }

        if (headerLines.length > 0 || metaLeft.childNodes.length > 0 || metaRight.childNodes.length > 0) {
            const headerEl = document.createElement("div");
            headerEl.className = "sql-trace-detail-header";
            for (let i = 0; i < headerLines.length; i++) {
                headerEl.appendChild(headerLines[i]);
            }
            if (metaLeft.childNodes.length > 0 || metaRight.childNodes.length > 0) {
                const summaryRow = document.createElement("div");
                summaryRow.className = "sql-trace-detail-summary-row";
                summaryRow.appendChild(metaLeft);
                summaryRow.appendChild(metaRight);
                headerEl.appendChild(summaryRow);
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
