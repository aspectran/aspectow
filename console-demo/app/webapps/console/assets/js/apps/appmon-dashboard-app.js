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

import { createApp, nextTick, onMounted, onUnmounted } from 'vue';

export const meta = {
    title: 'Application Monitoring',
    group: 'cluster-menu',
    groupLabel: 'Cluster',
    style: 'monitoring-page'
};

let assetsLoadPromise = null;

function readSsrInitialState() {
    const el = document.getElementById('initial-state');
    if (!el) return null;
    try {
        return JSON.parse(el.textContent || '{}');
    } catch (err) {
        console.warn('Failed to parse #initial-state JSON:', err);
        return null;
    }
}

function loadStylesheet(href) {
    if (document.querySelector(`link[rel="stylesheet"][href="${href}"]`)) {
        return Promise.resolve();
    }
    return new Promise((resolve) => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        link.onload = () => resolve();
        link.onerror = () => {
            console.warn('Failed to load AppMon stylesheet:', href);
            resolve();
        };
        document.head.appendChild(link);
    });
}

function loadScript(src) {
    if (document.querySelector(`script[src="${src}"]`)) {
        return Promise.resolve();
    }
    return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = src;
        script.async = false;
        script.onload = () => resolve();
        script.onerror = () => reject(new Error(`Failed to load AppMon script: ${src}`));
        document.head.appendChild(script);
    });
}

async function ensureAppMonAssets() {
    if (typeof DashboardBuilder !== 'undefined') {
        return;
    }
    if (assetsLoadPromise) {
        return assetsLoadPromise;
    }

    assetsLoadPromise = (async () => {
        const configEl = document.getElementById('appmon-assets-config');
        if (!configEl) {
            throw new Error('AppMon assets configuration (#appmon-assets-config) not found.');
        }
        const config = JSON.parse(configEl.textContent || '{}');
        const styles = Array.isArray(config.styles) ? config.styles : [];
        const scripts = Array.isArray(config.scripts) ? config.scripts : [];

        await Promise.all(styles.map((href) => loadStylesheet(href)));
        for (const src of scripts) {
            await loadScript(src);
        }
    })();

    try {
        await assetsLoadPromise;
    } catch (err) {
        assetsLoadPromise = null;
        throw err;
    }
}

export function mount(container, routeContext) {
    const basePath = routeContext.basePath || '';
    const isPopup = document.body.classList.contains('popup') || routeContext.query?.layout === 'popup';

    let builder = null;

    const app = createApp({
        setup() {
            onMounted(async () => {
                await ensureAppMonAssets();

                let initial = readSsrInitialState();
                const paramApps = routeContext.params?.appsToSubscribe || '';
                if (!initial) {
                    const query = paramApps ? `?appsToSubscribe=${encodeURIComponent(paramApps)}` : '';
                    const response = await fetch(`${basePath}/appmon/dashboard/init${query}`);
                    initial = await response.json();
                }

                await nextTick();

                const appsToSubscribe = initial.appsToSubscribe || paramApps || '';
                const nodeToSubscribe = routeContext.query?.nodeId || null;

                builder = new DashboardBuilder({});
                builder.build(basePath, appsToSubscribe, nodeToSubscribe);
            });

            onUnmounted(() => {
                if (builder && typeof builder.destroy === 'function') {
                    builder.destroy();
                    builder = null;
                }
            });

            return {
                isPopup
            };
        },
        template: `
            <div class="group-bar" style="display: none;">
                <ul class="group tabs flat nav nav-tabs">
                    <li class="tabs-title nav-item">
                        <a class="nav-link">
                            <i class="bi bi-collection"></i> <span class="title">Group-1</span>
                            <i class="indicator bi bi-lightning-charge-fill" data-icon-connected="bi-lightning-charge-fill" data-icon-disconnected="bi-ban" data-icon-error="bi-exclamation-octagon"></i>
                        </a>
                    </li>
                </ul>
            </div>
            <div class="node-bar" style="display: none;">
                <ul class="node tabs flat nav nav-tabs">
                    <li class="tabs-title nav-item">
                        <a class="nav-link">
                            <i class="bi bi-server"></i><span class="number"></span> <span class="title">Node-1</span>
                            <i class="indicator bi bi-lightning-charge-fill" data-icon-connected="bi-lightning-charge-fill" data-icon-disconnected="bi-ban" data-icon-error="bi-exclamation-octagon"></i>
                        </a>
                    </li>
                </ul>
            </div>
            <div class="node metrics-bar" style="display: none;">
                <div class="node-badge">
                    <i class="bi bi-server"></i><span class="number"></span>
                </div>
                <div class="node-metrics" style="display: none;">
                    <div class="metric">
                        <dl>
                            <dt><span class="name"></span></dt>
                            <dd><span class="value"></span><small class="unit"></small></dd>
                            <dd class="sparkline-wrap" title="Click to view metric history"><canvas class="sparkline" width="48" height="16"></canvas></dd>
                        </dl>
                    </div>
                </div>
                <div class="app-metrics" style="display: none;">
                    <div class="metric">
                        <dl>
                            <dt><span class="name"></span></dt>
                            <dd><span class="value"></span><small class="unit"></small></dd>
                            <dd class="sparkline-wrap" title="Click to view metric history"><canvas class="sparkline" width="48" height="16"></canvas></dd>
                        </dl>
                    </div>
                </div>
                <div class="metrics-bar-actions">
                    <button type="button" class="btn-toggle-charts" title="Expand metric charts" aria-expanded="false">
                        <i class="bi bi-graph-up"></i>
                    </button>
                </div>
                <div class="metrics-charts-panel" style="display: none;"></div>
            </div>
            <div class="app-bar" style="display: none;">
                <ul class="app tabs flat nav nav-tabs">
                    <li class="tabs-title nav-item">
                        <a class="nav-link"><i class="bi bi-box"></i> <span class="title">App 1</span> <i class="indicator bi bi-lightning-charge-fill"></i></a>
                    </li>
                </ul>
                <div class="app-controls" style="display: none;">
                    <button type="button" class="btn btn-sm sql-toggle" title="Toggle SQL profiling" style="display: none;">
                        <i class="bi bi-database"></i><span>SQL</span>
                    </button>
                    <button type="button" class="btn btn-sm log-toggle" title="Toggle log output" style="display: none;">
                        <i class="bi bi-terminal"></i><span>Log</span>
                    </button>
                </div>
            </div>
            <div class="dashboard-grid row g-0" style="display: none;">
                <div class="col-12 col-lg-6 event-box">
                    <div class="control-bar">
                        <div class="options d-flex align-items-center gap-1">
                            <div class="metrics-options btn-group" title="Toggle metrics in Group View">
                                <a class="btn metrics-toggle" title="Toggle metrics"><i class="bi bi-speedometer2"></i></a>
                                <a class="btn metrics-charts-toggle" title="Expand all metric charts" aria-expanded="false"><i class="bi bi-graph-up"></i></a>
                            </div>
                        </div>
                    </div>
                    <div class="track-box">
                        <canvas class="traffic-canvas"></canvas>
                        <div class="track-stack">
                            <div class="activity-status-plate">
                                <div class="bottom-plate-left"></div>
                                <div class="bottom-plate-right"></div>
                            </div>
                            <div class="activity-status">
                                <div class="current" title="Current activities"><span class="total"></span></div>
                                <div class="interim" title="Activities tallied during the sampling period"><span class="errors"></span><span class="separator">-</span><span class="total"></span></div>
                                <div class="cumulative" title="Total cumulative activities recorded"><span class="total"></span></div>
                                <div class="sampling-timer-bar"></div>
                                <div class="sampling-timer-status" title="Sampling interval"></div>
                            </div>
                        </div>
                    </div>
                    <div class="session-box">
                        <div class="row g-0">
                            <div class="col-sm-12 col-md-3">
                                <div class="status-panel">
                                    <div class="session-stats">
                                        <div class="stats-highlights">
                                            <div class="stat-card stat-users" title="Click to view active users table">
                                                <span class="stat-label">Active Users</span>
                                                <span class="number numberOfUsers">0</span>
                                            </div>
                                            <div class="stat-card" title="The number of active sessions">
                                                <span class="stat-label">Active Sessions</span>
                                                <span class="number numberOfActives">0</span>
                                            </div>
                                        </div>
                                        <div class="stat-peak-bar" title="Active sessions relative to peak">
                                            <div class="peak-bar-track">
                                                <div class="peak-bar-fill" style="width: 0;"></div>
                                            </div>
                                            <div class="peak-bar-info">
                                                <span><span class="peak-ratio">0%</span> of peak</span>
                                                <span class="highestNumberOfActives">0</span>
                                            </div>
                                        </div>
                                        <div class="stats-sub-grid">
                                            <div class="sub-item" title="The highest number of sessions that have been active at a single time">
                                                <span class="sub-label">Peak</span>
                                                <span class="number highestNumberOfActives">0</span>
                                            </div>
                                            <div class="sub-item" title="The number of sessions created since system bootup">
                                                <span class="sub-label">Created</span>
                                                <span class="number numberOfCreated">0</span>
                                            </div>
                                            <div class="sub-item" title="The number of expired sessions">
                                                <span class="sub-label">Expired</span>
                                                <span class="number numberOfExpired">0</span>
                                            </div>
                                            <div class="sub-item rejected-item" title="The number of rejected sessions due to reaching the maximum session limit">
                                                <span class="sub-label">Rejected</span>
                                                <span class="number numberOfRejected">0</span>
                                            </div>
                                        </div>
                                    </div>
                                    <p class="uptime" title="Click to toggle between Uptime and Start Time"><i class="bi bi-clock-history icon"></i><span class="uptime-text"></span></p>
                                    <div class="knob-bar" title="Toggle session stats"><div class="knob"><i class="bi bi-chevron-down"></i></div></div>
                                </div>
                            </div>
                            <div class="col-sm-12 col-md-9">
                                <div class="ground-panel">
                                    <div class="session-list-wrap">
                                        <div class="session-node-filter btn-group" style="display: none;">
                                            <button type="button" class="btn btn-node on" data-node-id="">All</button>
                                        </div>
                                        <ul class="sessions"></ul>
                                    </div>
                                    <div class="session-table-wrap" style="display: none;"></div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="col-12 col-lg-6 charts-box">
                    <div class="control-bar">
                        <div class="options d-flex align-items-center gap-1">
                            <i class="bi bi-bar-chart-line"></i>
                            <div class="date-unit-options btn-group" title="Select period">
                                <a class="btn default on" data-period="live">5m</a><a class="btn" data-period="day">1D</a><a class="btn" data-period="week">1W</a><a class="btn" data-period="month">1M</a><a class="btn" data-period="year">1Y</a>
                            </div>
                            <div class="date-offset-options btn-group" title="Date offset options">
                                <a class="btn previous" data-offset="previous" title="Previous"><i class="bi bi-rewind-fill"></i></a><a class="btn current disabled" data-offset="current" title="Latest"><i class="bi bi-skip-forward-fill"></i></a>
                            </div>
                            <div class="date-navigator btn-group" style="display: none;" title="Navigate date">
                                <a class="btn btn-prev" title="Previous"><i class="bi bi-chevron-left"></i></a>
                                <a class="btn btn-date" title="Select date">
                                    <span class="date-label"></span><i class="bi bi-calendar3 ms-1"></i>
                                    <input type="date" class="date-picker-input" tabindex="-1" aria-hidden="true">
                                </a>
                                <a class="btn btn-next" title="Next"><i class="bi bi-chevron-right"></i></a>
                                <a class="btn btn-today" title="Jump to today">Today</a>
                            </div>
                            <div class="speed-options btn-group d-none" title="Speed options">
                                <a class="btn faster" title="Faster polling interval"><i class="bi bi-fast-forward"></i></a>
                            </div>
                            <div v-if="!isPopup" class="popup-options btn-group d-none d-md-inline-block pwa-d-none ms-auto">
                                <button type="button" class="btn bi bi-box-arrow-up-right open-popup" title="Open in Popup"></button>
                            </div>
                        </div>
                    </div>
                    <div class="chart-box" style="display: none;">
                        <div class="chart">
                            <div class="chart-zoom-controls btn-group" style="display: none;">
                                <button class="btn btn-zoom-in bi bi-zoom-in" type="button" title="Zoom in"></button>
                                <button class="btn btn-zoom-out bi bi-zoom-out" type="button" title="Zoom out"></button>
                                <button class="btn btn-zoom-reset bi bi-fullscreen-exit" type="button" title="Reset zoom"></button>
                                <div class="btn-group chart-options-dropdown" role="group">
                                    <button class="btn btn-chart-options bi bi-three-dots" type="button" data-bs-toggle="dropdown" data-bs-display="static" aria-expanded="false" title="Chart options"></button>
                                    <ul class="dropdown-menu dropdown-menu-end">
                                        <li><a class="dropdown-item option-view-table" href="javascript:void(0);"><i class="bi bi-table me-2"></i><span>View as table</span></a></li>
                                        <li><a class="dropdown-item option-download-csv" href="javascript:void(0);"><i class="bi bi-file-earmark-spreadsheet me-2"></i><span>Download CSV</span></a></li>
                                        <li><a class="dropdown-item option-download-png" href="javascript:void(0);"><i class="bi bi-file-earmark-image me-2"></i><span>Download PNG</span></a></li>
                                    </ul>
                                </div>
                            </div>
                        </div>
                        <div class="loading-overlay">
                            <div class="spinner-border" role="status"></div>
                        </div>
                    </div>
                    <div class="chart-box available">
                        <div class="chart"></div>
                    </div>
                    <div class="chart-box available">
                        <div class="chart"></div>
                    </div>
                </div>
                <div class="col-12 sql-traces-box" style="display: none;">
                    <div class="sql-traces-header">
                        <div class="sql-traces-title">
                            <i class="bi bi-database-exclamation me-1"></i>
                            <span>SQL Traces</span>
                            <span class="badge rounded-pill sql-trace-count ms-1">0</span>
                            <span class="sql-trace-dropped ms-2" style="display: none;"></span>
                        </div>
                        <div class="sql-traces-actions">
                            <button type="button" class="btn btn-sql-capture-all" title="Temporarily capture all SQL queries" style="display: none;">
                                <i class="bi bi-funnel"></i><span class="btn-label">All SQL</span>
                            </button>
                            <button type="button" class="btn btn-sql-capture-params" title="Temporarily capture SQL bind parameter values" style="display: none;">
                                <i class="bi bi-braces"></i><span class="btn-label">Params</span>
                            </button>
                            <button type="button" class="btn btn-clear-sql-traces bi bi-trash" title="Clear SQL traces"></button>
                            <button type="button" class="btn btn-expand-sql-traces bi bi-arrows-fullscreen" title="Expand" data-title-expand="Expand" data-title-compress="Compress"></button>
                            <button type="button" class="btn btn-toggle-sql-traces bi bi-chevron-up" title="Collapse/Expand SQL traces"></button>
                        </div>
                    </div>
                    <div class="sql-traces-body">
                        <div class="row g-0 sql-traces-split">
                            <div class="col-12 col-lg-6 sql-traces-list-pane">
                                <div class="sql-traces-empty">No slow or N+1 SQL traces captured yet.</div>
                                <div class="sql-traces-list"></div>
                            </div>
                            <div class="col-12 col-lg-6 sql-traces-detail-pane">
                                <div class="sql-traces-detail-empty">Select a trace to inspect SQL statements.</div>
                                <div class="sql-traces-detail-content" style="display: none;"></div>
                            </div>
                        </div>
                    </div>
                </div>
                <div class="col-12 console-box">
                    <div class="status-bar">
                        <h4 class="ellipses"></h4>
                        <a class="load-previous" title="Load previous logs">
                            <i class="icon bi bi-arrow-up-circle"></i>
                        </a>
                        <a class="clear-screen" title="Clear screen">
                            <i class="icon bi bi-trash"></i>
                        </a>
                        <a class="pause-switch" title="Pause log output" data-title-pause="Pause log output" data-title-resume="Resume log output">
                            <i class="icon bi bi-pause" data-icon-pause="bi-pause" data-icon-resume="bi-play-fill"></i>
                        </a>
                        <a class="wide-switch d-none d-lg-inline-block" title="Full width" data-title-wide="Full width" data-title-normal="Half width">
                            <i class="icon bi bi-arrows-expand-vertical" data-icon-wide="bi-arrows-expand-vertical" data-icon-normal="bi-arrows-collapse-vertical"></i>
                        </a>
                        <a class="expand-switch" title="Expand" data-title-expand="Expand" data-title-compress="Compress">
                            <i class="icon bi bi-arrows-fullscreen" data-icon-expand="bi-arrows-fullscreen" data-icon-compress="bi-fullscreen-exit"></i>
                        </a>
                        <a class="tailing-switch" title="Disable Auto Scroll" data-title-on="Disable Auto Scroll" data-title-off="Enable Auto Scroll">
                            <i class="tailing-status"></i>
                        </a>
                    </div>
                    <pre class="console"></pre>
                </div>
            </div>
            <div id="appmon-loading-message" class="mx-4 my-5 p-4 p-md-5 border rounded bg-light-subtle shadow-sm">
                <div class="d-flex flex-column align-items-center gap-4 text-muted">
                    <div class="spinner-border" role="status"></div>
                    <span>Loading Dashboard...</span>
                </div>
            </div>
            <div id="appmon-empty-message" class="text-center mx-4 my-5 p-4 p-md-5 border rounded bg-light-subtle shadow-sm" style="display: none;">
                <i class="bi bi-box-seam display-1 text-muted mb-4 d-block"></i>
                <h3 class="fw-bold">No Monitored Applications Found</h3>
                <p class="text-muted mb-2">There are currently no verified applications available to monitor.</p>
                <p class="text-muted small mb-4">Please check your backend configuration or ensure that monitored applications are running.</p>
                <div class="d-flex justify-content-center gap-2">
                    <button type="button" class="btn btn-primary retry-btn">
                        <i class="bi bi-arrow-clockwise me-1"></i> Retry
                    </button>
                </div>
            </div>
            <div id="appmon-popup-message" class="text-center mx-4 my-5 p-3 p-md-5 border rounded bg-light-subtle" style="display: none;">
                <i class="bi bi-window-stack display-1 text-muted mb-4"></i>
                <h3>Application Monitoring is running in a popup window</h3>
                <p class="text-muted">Monitoring has been suspended in this window to save resources.</p>
                <button type="button" class="btn btn-primary mt-3 resume-here">
                    <i class="bi bi-play-fill"></i> Resume monitoring here
                </button>
            </div>
            <div id="metric-popover" class="metric-popover" style="display: none;">
                <div class="popover-arrow"></div>
                <div class="popover-header">
                    <div class="popover-title-area">
                        <span class="popover-title"></span>
                        <span class="popover-current"></span>
                    </div>
                    <button type="button" class="btn-close-popover" title="Close"><i class="bi bi-x"></i></button>
                </div>
                <div class="popover-body">
                    <div class="popover-chart-wrap">
                        <canvas class="popover-chart" width="296" height="110"></canvas>
                    </div>
                    <div class="popover-stats">
                        <span class="stat-item"><span class="stat-label">Min</span><span class="stat-val stat-min">-</span></span>
                        <span class="stat-item"><span class="stat-label">Max</span><span class="stat-val stat-max">-</span></span>
                        <span class="stat-item"><span class="stat-label">Avg</span><span class="stat-val stat-avg">-</span></span>
                    </div>
                    <div class="popover-details"></div>
                </div>
            </div>
        `
    });

    app.mount(container);

    return () => {
        app.unmount();
    };
}
