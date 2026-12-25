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
