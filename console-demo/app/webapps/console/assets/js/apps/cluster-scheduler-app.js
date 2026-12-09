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

import { createApp, ref, reactive, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { useConsoleClient } from '@console/composables/useConsoleClient.js';

export const meta = {
    title: 'Scheduler Manager',
    group: 'cluster-menu',
    groupLabel: 'Cluster',
    style: 'scheduler-page'
};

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

function formatNodeOptionLabel(n) {
    let title = (n.title && n.title !== n.id) ? `${n.title} (${n.id})` : n.id;
    if (n.console) title += ' [Console]';
    if (n.status && n.status.toUpperCase() === 'DEAD') title += ' [DEAD]';
    else if (n.hasSchedulerManager === false) title += ' [NO SCHEDULER MANAGER]';
    return title;
}

function normalizeJobs(jobField) {
    if (!jobField) return [];
    return Array.isArray(jobField) ? jobField : [jobField];
}

export function mount(container, routeContext) {
    const basePath = routeContext.basePath || '';

    const app = createApp({
        setup() {
            const { fetchToken, connectClient, stopAll } = useConsoleClient(basePath);

            const loading = ref(true);
            const clusterMode = ref('');
            const myNodeId = ref('');
            const hasJobLockProvider = ref(false);
            const nodes = ref([]);
            const currentNodeId = ref(routeContext.query?.nodeId || '');
            const permissions = ref({ canViewScheduler: true });

            const viewMode = ref('dashboard');
            const nodeSearch = ref('');

            const isGatewayMode = computed(() => clusterMode.value === 'gateway');
            const isDirectMode = computed(() => clusterMode.value !== 'gateway');

            // WebSocket client tracking
            let gatewayClient = null;
            const directClients = {};
            const clientStates = reactive({});
            const gatewayState = ref({ established: false, retryCount: 0, maxRetries: 0 });

            // Dashboard state
            const dashboardNodeInfo = reactive({});
            const pulsingNodes = reactive({});
            const dashboardLogs = ref([]);
            const dashboardLogRef = ref(null);
            const dashboardAutoScroll = ref(true);
            const dashboardLogExpanded = ref(false);
            const dashboardLogPlaceholder = ref('Listening for live log events from all cluster nodes...');

            // Detail state
            const detailState = reactive({
                status: 'loading', // loading | ready | dead | unsupported | empty
                services: []
            });
            const expandedSchedules = reactive({});
            const serviceLogs = reactive({});
            const serviceLogRefs = {};

            // Bulk control modal state
            const bulkModalRef = ref(null);
            const bulkExcludeConsole = ref(true);
            const selectedBulkNodes = ref([]);
            const bulkServiceName = ref('');
            const bulkTargetType = ref('schedule');
            const bulkTargetId = ref('');
            const bulkAction = ref('bulkEnable');

            // Timers
            const dashboardNodeTimers = {};
            const pulseTimers = {};
            let detailNodeTimer = null;
            let bulkRefreshTimer = null;

            const setServiceLogRef = (loggingGroup) => (el) => {
                if (el) {
                    serviceLogRefs[loggingGroup] = el;
                } else {
                    delete serviceLogRefs[loggingGroup];
                }
            };

            const ensureServiceLog = (loggingGroup) => {
                if (!serviceLogs[loggingGroup]) {
                    serviceLogs[loggingGroup] = {
                        lines: [],
                        loading: false,
                        noMoreLogs: false,
                        autoScroll: true,
                        expanded: false,
                        cleared: false
                    };
                }
                return serviceLogs[loggingGroup];
            };

            const getConsoleClient = (nodeId) => {
                if (isGatewayMode.value) return gatewayClient;
                return directClients[nodeId || currentNodeId.value];
            };

            const getClientState = (nodeId) => {
                if (isGatewayMode.value) return gatewayState.value;
                return clientStates[nodeId || currentNodeId.value] || { established: false, retryCount: 0, maxRetries: 0 };
            };

            const connectionIndicator = computed(() => {
                if (viewMode.value === 'detail') {
                    const st = getClientState(currentNodeId.value);
                    const targetNode = nodes.value.find((n) => n.id === currentNodeId.value);
                    const isDead = targetNode && targetNode.status && targetNode.status.toUpperCase() === 'DEAD';
                    if (isDead) return { text: 'NODE DEAD', badgeClass: 'bg-danger' };
                    if (st.established) return { text: 'CONNECTED', badgeClass: 'bg-success' };
                    if (st.retryCount > 0) return { text: `RECONNECTING (${st.retryCount}/${st.maxRetries})...`, badgeClass: 'bg-warning' };
                    return { text: 'CONNECTING...', badgeClass: 'bg-secondary' };
                }

                if (isGatewayMode.value) {
                    const st = gatewayState.value;
                    if (st.established) return { text: 'CONNECTED', badgeClass: 'bg-success' };
                    if (st.retryCount > 0) return { text: `RECONNECTING (${st.retryCount}/${st.maxRetries})...`, badgeClass: 'bg-warning' };
                    return { text: 'CONNECTING...', badgeClass: 'bg-secondary' };
                }

                const total = nodes.value.length;
                let connected = 0;
                let connecting = 0;
                nodes.value.forEach((n) => {
                    const st = clientStates[n.id];
                    if (st?.established) connected++;
                    else if (st?.retryCount > 0) connecting++;
                });
                if (connected === total && total > 0) return { text: 'CONNECTED', badgeClass: 'bg-success' };
                if (connected > 0) return { text: `PARTIALLY CONNECTED (${connected}/${total})`, badgeClass: 'bg-warning' };
                if (connecting > 0) return { text: 'CONNECTING...', badgeClass: 'bg-warning' };
                return { text: 'DISCONNECTED', badgeClass: 'bg-danger' };
            });

            const filteredDashboardNodes = computed(() => {
                const q = nodeSearch.value.trim().toLowerCase();
                if (!q) return nodes.value;
                return nodes.value.filter((n) => {
                    const title = n.title || n.id;
                    return `${n.id} ${title} ${n.group || ''}`.toLowerCase().includes(q);
                });
            });

            const groupedNodeOptions = computed(() => {
                const groups = [...new Set(nodes.value.map((n) => n.group).filter(Boolean))];
                const optGroups = groups.map((g) => ({
                    label: g,
                    options: nodes.value.filter((n) => n.group === g).map((n) => ({
                        value: n.id,
                        label: formatNodeOptionLabel(n),
                        isDead: n.status && n.status.toUpperCase() === 'DEAD',
                        isUnsupported: n.hasSchedulerManager === false
                    }))
                }));
                const noGroup = nodes.value.filter((n) => !n.group).map((n) => ({
                    value: n.id,
                    label: formatNodeOptionLabel(n),
                    isDead: n.status && n.status.toUpperCase() === 'DEAD',
                    isUnsupported: n.hasSchedulerManager === false
                }));
                return { optGroups, noGroup };
            });

            const flatNodeOptions = computed(() => {
                return nodes.value.map((n) => ({
                    value: n.id,
                    label: formatNodeOptionLabel(n),
                    isDead: n.status && n.status.toUpperCase() === 'DEAD',
                    isUnsupported: n.hasSchedulerManager === false
                }));
            });

            const summaryStats = computed(() => {
                if (viewMode.value === 'dashboard') {
                    let activeSchedules = 0;
                    let activeJobs = 0;
                    let isolated = 0;
                    nodes.value.forEach((n) => {
                        const info = dashboardNodeInfo[n.id];
                        if (info && info.state === 'live') {
                            activeSchedules += info.activeSchedules || 0;
                            activeJobs += info.activeJobs || 0;
                            isolated += info.isolatedItems || 0;
                        }
                    });
                    return { activeSchedules, activeJobs, isolated, targetLabel: 'ALL NODES' };
                }

                if (detailState.status !== 'ready') {
                    return { activeSchedules: '-', activeJobs: '-', isolated: '-', targetLabel: currentNodeId.value || '-' };
                }

                let activeSchedules = 0;
                let activeJobs = 0;
                let isolated = 0;
                detailState.services.forEach((service) => {
                    (service.schedules || []).forEach((schedule) => {
                        const schedEnabled = !schedule.disabled;
                        if (schedEnabled) activeSchedules++;
                        if (schedule.isolated) isolated++;
                        normalizeJobs(schedule.job).forEach((job) => {
                            if (!job.disabled && schedEnabled) activeJobs++;
                            if (job.isolated) isolated++;
                        });
                    });
                });
                return { activeSchedules, activeJobs, isolated, targetLabel: currentNodeId.value || '-' };
            });

            // Bulk control computed helpers
            const liveNodesForBulk = computed(() => {
                return nodes.value.filter((n) => !(n.status && n.status.toUpperCase() === 'DEAD'));
            });
            const hasConsoleNodesForBulk = computed(() => liveNodesForBulk.value.some((n) => n.console));
            const bulkNodeGroups = computed(() => {
                const map = {};
                liveNodesForBulk.value.forEach((n) => {
                    const g = n.group || 'Ungrouped';
                    if (!map[g]) map[g] = [];
                    map[g].push(n);
                });
                return Object.entries(map).map(([name, items]) => ({ name, items }));
            });

            const isBulkNodeDisabled = (n) => {
                return n.hasSchedulerManager === false || (Boolean(n.console) && bulkExcludeConsole.value);
            };

            const isBulkGroupChecked = (items) => {
                const enabled = items.filter((n) => !isBulkNodeDisabled(n));
                return enabled.length > 0 && enabled.every((n) => selectedBulkNodes.value.includes(n.id));
            };

            const toggleBulkGroup = (items, checked) => {
                const enabledIds = items.filter((n) => !isBulkNodeDisabled(n)).map((n) => n.id);
                const next = new Set(selectedBulkNodes.value);
                if (checked) enabledIds.forEach((id) => next.add(id));
                else enabledIds.forEach((id) => next.delete(id));
                selectedBulkNodes.value = Array.from(next);
            };

            const selectAllBulk = () => {
                selectedBulkNodes.value = liveNodesForBulk.value.filter((n) => !isBulkNodeDisabled(n)).map((n) => n.id);
            };

            const deselectAllBulk = () => {
                selectedBulkNodes.value = [];
            };

            const onBulkExcludeConsoleChange = () => {
                if (bulkExcludeConsole.value) {
                    const consoleIds = new Set(liveNodesForBulk.value.filter((n) => n.console).map((n) => n.id));
                    selectedBulkNodes.value = selectedBulkNodes.value.filter((id) => !consoleIds.has(id));
                }
            };

            const openBulkModal = () => {
                selectedBulkNodes.value = [];
                bulkExcludeConsole.value = true;
                if (bulkModalRef.value && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                    bootstrap.Modal.getOrCreateInstance(bulkModalRef.value).show();
                }
            };

            const updateUrlNodeId = (nodeId) => {
                const url = new URL(window.location.href);
                if (nodeId) url.searchParams.set('nodeId', nodeId);
                else url.searchParams.delete('nodeId');
                window.history.replaceState(window.history.state || {}, '', url);
            };

            const refreshNodeList = async () => {
                try {
                    const response = await fetch(`${basePath}/cluster/scheduler/nodes`);
                    const res = await response.json();
                    if (res.success && Array.isArray(res.data)) {
                        nodes.value = res.data;
                        return res.data;
                    }
                } catch (err) {
                    console.error('Failed to refresh node list:', err);
                }
                return nodes.value;
            };

            const markDashboardNodeUnsupported = (nodeId) => {
                delete dashboardNodeTimers[nodeId];
                const targetNode = nodes.value.find((n) => n.id === nodeId);
                if (targetNode) targetNode.hasSchedulerManager = false;
                dashboardNodeInfo[nodeId] = { state: 'unsupported' };
            };

            const markDashboardNodeDead = (nodeId) => {
                if (dashboardNodeTimers[nodeId]) {
                    clearTimeout(dashboardNodeTimers[nodeId]);
                    delete dashboardNodeTimers[nodeId];
                }
                const targetNode = nodes.value.find((n) => n.id === nodeId);
                if (targetNode) targetNode.status = 'DEAD';
                dashboardNodeInfo[nodeId] = { state: 'dead' };
            };

            const requestDashboardNodeServices = (nodeId) => {
                if (dashboardNodeTimers[nodeId]) {
                    clearTimeout(dashboardNodeTimers[nodeId]);
                }
                const client = getConsoleClient(nodeId);
                const st = getClientState(nodeId);
                if (!client || !st.established) return;

                client.sendMessage({
                    header: 'execute',
                    targetNodeId: nodeId,
                    command: 'services'
                });

                dashboardNodeTimers[nodeId] = setTimeout(() => {
                    markDashboardNodeUnsupported(nodeId);
                }, 3000);
            };

            const initDashboardCards = () => {
                nodes.value.forEach((n) => {
                    const isDead = n.status && n.status.toUpperCase() === 'DEAD';
                    if (isDead) {
                        dashboardNodeInfo[n.id] = { state: 'dead' };
                    } else if (n.hasSchedulerManager === false) {
                        dashboardNodeInfo[n.id] = { state: 'unsupported' };
                    } else {
                        dashboardNodeInfo[n.id] = { state: 'connecting' };
                        requestDashboardNodeServices(n.id);
                    }
                });
            };

            const showDetailViewUnsupportedError = (nodeId) => {
                if (detailNodeTimer) {
                    clearTimeout(detailNodeTimer);
                    detailNodeTimer = null;
                }
                const targetNode = nodes.value.find((n) => n.id === nodeId);
                if (targetNode) targetNode.hasSchedulerManager = false;
                detailState.status = 'unsupported';
                detailState.services = [];
            };

            const requestDetailNodeServices = (nodeId) => {
                if (detailNodeTimer) {
                    clearTimeout(detailNodeTimer);
                    detailNodeTimer = null;
                }
                const targetNode = nodes.value.find((n) => n.id === nodeId);
                if (targetNode && targetNode.hasSchedulerManager === false) {
                    showDetailViewUnsupportedError(nodeId);
                    return;
                }
                const client = getConsoleClient(nodeId);
                const st = getClientState(nodeId);
                if (!client || !st.established) return;

                detailState.status = 'loading';
                detailState.services = [];

                client.sendMessage({
                    header: 'execute',
                    targetNodeId: nodeId,
                    command: 'services'
                });

                detailNodeTimer = setTimeout(() => {
                    showDetailViewUnsupportedError(nodeId);
                }, 3000);
            };

            const connectToNode = async (nodeId, forceStatusCheck = false) => {
                if (forceStatusCheck) {
                    await refreshNodeList();
                }
                currentNodeId.value = nodeId;
                const targetNode = nodes.value.find((n) => n.id === nodeId);
                if (targetNode && targetNode.status && targetNode.status.toUpperCase() === 'DEAD') {
                    detailState.status = 'dead';
                    detailState.services = [];
                    return;
                }

                const client = getConsoleClient(nodeId);
                const st = getClientState(nodeId);
                if (client && st.established) {
                    if (isGatewayMode.value) {
                        client.sendMessage({ header: 'subscribe', targetNodeId: nodeId });
                    }
                    if (viewMode.value === 'detail') {
                        requestDetailNodeServices(nodeId);
                    }
                } else if (isDirectMode.value && client) {
                    client.openSocket();
                } else if (isGatewayMode.value) {
                    const token = await fetchToken();
                    startClients(token);
                }
            };

            const switchToDashboardView = () => {
                viewMode.value = 'dashboard';
                initDashboardCards();
            };

            const switchToDetailView = (nodeId) => {
                viewMode.value = 'detail';
                const targetId = nodeId || currentNodeId.value;
                if (targetId) {
                    currentNodeId.value = targetId;
                    updateUrlNodeId(targetId);
                }
                connectToNode(targetId);
            };

            const onNodeSelectorChange = () => {
                updateUrlNodeId(currentNodeId.value);
                connectToNode(currentNodeId.value);
            };

            const refreshAll = async () => {
                await refreshNodeList();
                if (viewMode.value === 'dashboard') {
                    initDashboardCards();
                } else {
                    const client = getConsoleClient(currentNodeId.value);
                    const st = getClientState(currentNodeId.value);
                    if (client && st.established) {
                        requestDetailNodeServices(currentNodeId.value);
                    } else {
                        connectToNode(currentNodeId.value);
                    }
                }
            };

            const fetchPreviousLogs = (loggingGroup) => {
                const logState = ensureServiceLog(loggingGroup);
                const client = getConsoleClient(currentNodeId.value);
                const st = getClientState(currentNodeId.value);
                if (!client || !st.established) return;

                logState.loading = true;
                client.sendMessage({
                    header: 'execute',
                    targetNodeId: currentNodeId.value,
                    command: 'previousLogs',
                    loggingGroup,
                    loadedLines: logState.lines.length
                });
            };

            const prependLogLines = async (loggingGroup, rawLines) => {
                const logState = ensureServiceLog(loggingGroup);
                let parsedLines = rawLines;
                if (typeof parsedLines === 'string') {
                    try {
                        parsedLines = JSON.parse(parsedLines);
                    } catch {
                        parsedLines = [];
                    }
                }
                if (!Array.isArray(parsedLines) || parsedLines.length === 0) {
                    logState.noMoreLogs = true;
                    logState.loading = false;
                    return;
                }

                const el = serviceLogRefs[loggingGroup];
                const scrollHeightBefore = el ? el.scrollHeight : 0;

                logState.lines = [...parsedLines, ...logState.lines];
                logState.cleared = false;
                logState.loading = false;

                await nextTick();
                if (el) {
                    const scrollHeightAfter = el.scrollHeight;
                    el.scrollTop = el.scrollTop + (scrollHeightAfter - scrollHeightBefore);
                }
            };

            const onServiceLogScroll = (loggingGroup) => {
                const el = serviceLogRefs[loggingGroup];
                const logState = ensureServiceLog(loggingGroup);
                if (el && el.scrollTop === 0 && logState.lines.length > 0 && !logState.loading && !logState.noMoreLogs) {
                    fetchPreviousLogs(loggingGroup);
                }
            };

            const appendServiceLogLine = async (loggingGroup, logLine) => {
                const logState = ensureServiceLog(loggingGroup);
                if (logState.loading) return;
                logState.lines.push(logLine);
                logState.cleared = false;
                if (logState.lines.length > 2000) {
                    logState.lines.shift();
                }
                if (logState.autoScroll) {
                    await nextTick();
                    const el = serviceLogRefs[loggingGroup];
                    if (el) el.scrollTop = el.scrollHeight;
                }
            };

            const clearServiceLog = (loggingGroup) => {
                const logState = ensureServiceLog(loggingGroup);
                logState.lines = [];
                logState.noMoreLogs = false;
                logState.loading = false;
                logState.cleared = true;
            };

            const toggleExpandServiceLog = async (loggingGroup) => {
                const logState = ensureServiceLog(loggingGroup);
                logState.expanded = !logState.expanded;
                document.body.style.overflow = logState.expanded ? 'hidden' : '';
                if (logState.autoScroll) {
                    await nextTick();
                    const el = serviceLogRefs[loggingGroup];
                    if (el) el.scrollTop = el.scrollHeight;
                }
            };

            const appendDashboardLogLine = async (nodeId, owner, logLine) => {
                dashboardLogs.value.push({ nodeId: nodeId || 'unknown', owner, text: logLine });
                if (dashboardLogs.value.length > 2000) {
                    dashboardLogs.value.shift();
                }
                if (dashboardAutoScroll.value) {
                    await nextTick();
                    if (dashboardLogRef.value) {
                        dashboardLogRef.value.scrollTop = dashboardLogRef.value.scrollHeight;
                    }
                }
                if (nodeId) {
                    pulsingNodes[nodeId] = false;
                    await nextTick();
                    pulsingNodes[nodeId] = true;
                    if (pulseTimers[nodeId]) clearTimeout(pulseTimers[nodeId]);
                    pulseTimers[nodeId] = setTimeout(() => {
                        pulsingNodes[nodeId] = false;
                    }, 800);
                }
            };

            const clearClusterDashboardLog = () => {
                dashboardLogs.value = [];
                dashboardLogPlaceholder.value = 'Log cleared. Listening for live log events...';
            };

            const toggleExpandClusterDashboardLog = async () => {
                dashboardLogExpanded.value = !dashboardLogExpanded.value;
                document.body.style.overflow = dashboardLogExpanded.value ? 'hidden' : '';
                if (dashboardAutoScroll.value) {
                    await nextTick();
                    if (dashboardLogRef.value) {
                        dashboardLogRef.value.scrollTop = dashboardLogRef.value.scrollHeight;
                    }
                }
            };

            const updateDashboardNodeCard = (nodeId, services) => {
                if (dashboardNodeTimers[nodeId]) {
                    clearTimeout(dashboardNodeTimers[nodeId]);
                    delete dashboardNodeTimers[nodeId];
                }
                let totalSchedules = 0;
                let activeSchedules = 0;
                let activeJobs = 0;
                let isolatedItems = 0;

                (services || []).forEach((service) => {
                    (service.schedules || []).forEach((schedule) => {
                        totalSchedules++;
                        if (!schedule.disabled) activeSchedules++;
                        if (schedule.isolated) isolatedItems++;
                        normalizeJobs(schedule.job).forEach((job) => {
                            if (!job.disabled && !schedule.disabled) activeJobs++;
                            if (job.isolated) isolatedItems++;
                        });
                    });
                });

                dashboardNodeInfo[nodeId] = {
                    state: 'live',
                    totalSchedules,
                    activeSchedules,
                    activeJobs,
                    isolatedItems
                };
            };

            const applyStateUpdate = (stateData) => {
                if (!stateData) return;
                let parsed = stateData;
                if (typeof parsed === 'string') {
                    try {
                        parsed = JSON.parse(parsed);
                    } catch (e) {
                        console.error('Failed to parse stateData:', e);
                        return;
                    }
                }

                if (!parsed.success) {
                    alert(parsed.message || 'Failed to update state');
                    return;
                }

                const service = detailState.services.find((s) => s.serviceName === parsed.serviceName);
                if (!service || !service.schedules) return;

                if (parsed.type === 'schedule') {
                    const sched = service.schedules.find((sc) => sc.id === parsed.id);
                    if (sched) {
                        sched.disabled = Boolean(parsed.disabled);
                    }
                } else if (parsed.type === 'job') {
                    service.schedules.forEach((sc) => {
                        normalizeJobs(sc.job).forEach((j) => {
                            if (j.translet === parsed.id) {
                                j.disabled = Boolean(parsed.disabled);
                            }
                        });
                    });
                }
            };

            const toggleState = (serviceName, type, id, checked) => {
                const command = checked ? 'enable' : 'disable';
                const request = {
                    header: 'execute',
                    targetNodeId: currentNodeId.value,
                    command,
                    serviceName
                };
                if (type === 'schedule') request.scheduleId = id;
                if (type === 'job') request.jobName = id;

                const client = getConsoleClient(currentNodeId.value);
                const st = getClientState(currentNodeId.value);
                if (client && st.established) {
                    client.sendMessage(request);
                }
            };

            const toggleScheduleCollapse = (serviceName, scheduleId) => {
                const key = `${serviceName}::${scheduleId}`;
                expandedSchedules[key] = !expandedSchedules[key];
            };

            const isScheduleExpanded = (serviceName, scheduleId) => {
                return Boolean(expandedSchedules[`${serviceName}::${scheduleId}`]);
            };

            const executeBulkAction = () => {
                const targetIds = selectedBulkNodes.value.slice();
                if (targetIds.length === 0) {
                    alert('Please select at least one target node.');
                    return;
                }
                if (!bulkTargetId.value.trim()) {
                    alert('Please specify the Schedule ID or Job Name.');
                    return;
                }

                const command = bulkAction.value === 'bulkEnable'
                    ? 'enable'
                    : (bulkAction.value === 'bulkDisable' ? 'disable' : bulkAction.value);

                const request = {
                    header: 'execute',
                    command,
                    targetNodeIds: targetIds
                };
                if (bulkServiceName.value.trim()) {
                    request.serviceName = bulkServiceName.value.trim();
                }
                if (bulkTargetType.value === 'schedule') {
                    request.scheduleId = bulkTargetId.value.trim();
                } else {
                    request.jobName = bulkTargetId.value.trim();
                }

                if (isGatewayMode.value) {
                    if (gatewayClient && gatewayState.value.established) {
                        gatewayClient.sendMessage(request);
                    }
                } else {
                    targetIds.forEach((id) => {
                        const c = directClients[id];
                        const st = clientStates[id];
                        if (c && st?.established) {
                            const nodeReq = { ...request, targetNodeId: id };
                            delete nodeReq.targetNodeIds;
                            c.sendMessage(nodeReq);
                        }
                    });
                }

                if (bulkModalRef.value && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                    bootstrap.Modal.getInstance(bulkModalRef.value)?.hide();
                }

                if (bulkRefreshTimer) clearTimeout(bulkRefreshTimer);
                bulkRefreshTimer = setTimeout(() => {
                    if (viewMode.value === 'dashboard') {
                        initDashboardCards();
                    } else {
                        connectToNode(currentNodeId.value);
                    }
                }, 500);
            };

            const handleMessage = (response) => {
                const respNodeId = response.nodeId;
                if (response.header === 'services') {
                    const targetNode = nodes.value.find((n) => n.id === respNodeId);
                    if (targetNode && targetNode.hasSchedulerManager !== true) {
                        targetNode.hasSchedulerManager = true;
                    }
                    if (viewMode.value === 'detail') {
                        if (respNodeId === currentNodeId.value) {
                            if (detailNodeTimer) {
                                clearTimeout(detailNodeTimer);
                                detailNodeTimer = null;
                            }
                            const services = response.data || [];
                            if (services.length === 0) {
                                detailState.status = 'empty';
                                detailState.services = [];
                            } else {
                                detailState.status = 'ready';
                                detailState.services = services;
                                services.forEach((s) => {
                                    if (s.loggingGroup) {
                                        ensureServiceLog(s.loggingGroup);
                                        fetchPreviousLogs(s.loggingGroup);
                                    }
                                });
                            }
                        }
                    } else {
                        updateDashboardNodeCard(respNodeId, response.data);
                    }
                } else if (response.header === 'log') {
                    if (viewMode.value === 'dashboard') {
                        appendDashboardLogLine(response.nodeId, response.owner, response.data);
                    } else if (viewMode.value === 'detail' && respNodeId === currentNodeId.value) {
                        appendServiceLogLine(response.owner, response.data);
                    }
                } else if (response.header === 'previousLogs') {
                    if (viewMode.value === 'detail' && respNodeId === currentNodeId.value) {
                        prependLogLines(response.owner, response.data);
                    }
                } else if (response.header === 'stateUpdated' && response.data) {
                    if (viewMode.value === 'detail' && respNodeId === currentNodeId.value) {
                        applyStateUpdate(response.data);
                    } else if (viewMode.value === 'dashboard') {
                        const client = getConsoleClient(respNodeId);
                        const st = getClientState(respNodeId);
                        if (client && st.established) {
                            client.sendMessage({
                                header: 'execute',
                                targetNodeId: respNodeId,
                                command: 'services'
                            });
                        }
                    }
                } else if (response.header === 'nodeJoined') {
                    const joinedNodeId = response.nodeId;
                    refreshNodeList().then(() => {
                        const joinedNode = nodes.value.find((n) => n.id === joinedNodeId);
                        if (joinedNode) joinedNode.status = 'active';
                        if (viewMode.value === 'dashboard') {
                            initDashboardCards();
                        } else if (joinedNodeId === currentNodeId.value) {
                            setTimeout(() => connectToNode(currentNodeId.value), 1000);
                        }
                    });
                } else if (response.header === 'nodeLeft') {
                    const leftNodeId = response.nodeId;
                    refreshNodeList().then(() => {
                        if (viewMode.value === 'dashboard') {
                            if (leftNodeId) markDashboardNodeDead(leftNodeId);
                            else initDashboardCards();
                        }
                    });
                }
            };

            const createCallbacksForNode = (nodeInfo) => ({
                token: nodeInfo.token,
                onClose: () => {
                    const targetNode = nodes.value.find((n) => n.id === nodeInfo.id);
                    if (targetNode) {
                        targetNode.status = 'DEAD';
                        if (viewMode.value === 'dashboard') {
                            markDashboardNodeDead(nodeInfo.id);
                        }
                    }
                    if (isGatewayMode.value) {
                        gatewayState.value = { established: false, retryCount: 0, maxRetries: 0 };
                    } else {
                        clientStates[nodeInfo.id] = { established: false, retryCount: 0, maxRetries: 0 };
                    }
                },
                onRetry: (count, max) => {
                    if (isGatewayMode.value) {
                        gatewayState.value = { established: false, retryCount: count, maxRetries: max };
                    } else {
                        clientStates[nodeInfo.id] = { established: false, retryCount: count, maxRetries: max };
                    }
                },
                onFailed: () => {
                    const targetNode = nodes.value.find((n) => n.id === nodeInfo.id);
                    if (targetNode) {
                        targetNode.status = 'DEAD';
                        if (viewMode.value === 'dashboard') {
                            markDashboardNodeDead(nodeInfo.id);
                        }
                    }
                    if (isGatewayMode.value) {
                        gatewayState.value = { established: false, retryCount: 0, maxRetries: 0 };
                    } else {
                        clientStates[nodeInfo.id] = { established: false, retryCount: 0, maxRetries: 0 };
                    }
                    if (viewMode.value === 'detail' && nodeInfo.id === currentNodeId.value) {
                        detailState.status = 'dead';
                        detailState.services = [];
                    }
                },
                onEstablished: () => {
                    const targetNode = nodes.value.find((n) => n.id === nodeInfo.id);
                    if (targetNode) {
                        targetNode.status = 'LIVE';
                    }
                    if (isGatewayMode.value) {
                        gatewayState.value = { established: true, retryCount: 0, maxRetries: 0 };
                    } else {
                        clientStates[nodeInfo.id] = { established: true, retryCount: 0, maxRetries: 0 };
                    }

                    if (viewMode.value === 'detail') {
                        if (nodeInfo.id === currentNodeId.value) {
                            requestDetailNodeServices(currentNodeId.value);
                        }
                    } else {
                        nodes.value.forEach((n) => {
                            const isDead = n.status && n.status.toUpperCase() === 'DEAD';
                            if (!isDead && n.hasSchedulerManager !== false) {
                                requestDashboardNodeServices(n.id);
                            }
                        });
                    }
                },
                onMessage: (response) => {
                    if (response.error) {
                        console.error('Received error message:', response.error);
                        return;
                    }
                    if (!response.nodeId) {
                        response.nodeId = nodeInfo.id;
                    }
                    handleMessage(response);
                }
            });

            const startClients = (token) => {
                stopAll();
                if (viewMode.value === 'dashboard') {
                    initDashboardCards();
                }

                if (isGatewayMode.value) {
                    const targetNode = nodes.value.find((n) => n.id === currentNodeId.value) || nodes.value.find((n) => n.id === myNodeId.value);
                    const nodeId = targetNode ? targetNode.id : (currentNodeId.value || myNodeId.value);
                    const nodeInfo = {
                        id: nodeId,
                        port: null,
                        token,
                        endpoint: {
                            path: `${basePath}/nodes/${nodeId}`,
                            mode: targetNode?.endpoint ? targetNode.endpoint.mode : null
                        }
                    };
                    gatewayClient = connectClient(nodeInfo, createCallbacksForNode(nodeInfo), 'scheduler');
                } else {
                    nodes.value.forEach((n) => {
                        clientStates[n.id] = { established: false, retryCount: 0, maxRetries: 0 };
                        const nodeInfo = {
                            id: n.id,
                            port: n.port,
                            token,
                            endpoint: {
                                path: `${basePath}/nodes/${n.id}`,
                                mode: n.endpoint ? n.endpoint.mode : null
                            }
                        };
                        directClients[n.id] = connectClient(nodeInfo, createCallbacksForNode(nodeInfo), 'scheduler');
                    });
                }
            };

            const onEscapeKey = (e) => {
                if (e.key !== 'Escape') return;
                if (dashboardLogExpanded.value) {
                    toggleExpandClusterDashboardLog();
                }
                Object.keys(serviceLogs).forEach((grp) => {
                    if (serviceLogs[grp].expanded) {
                        toggleExpandServiceLog(grp);
                    }
                });
            };

            onMounted(async () => {
                window.addEventListener('keydown', onEscapeKey);

                let initial = readSsrInitialState();
                if (!initial) {
                    const q = currentNodeId.value ? `?nodeId=${encodeURIComponent(currentNodeId.value)}` : '';
                    const response = await fetch(`${basePath}/cluster/scheduler/init${q}`);
                    const res = await response.json();
                    initial = res.success ? res.data : res;
                }

                clusterMode.value = initial.clusterMode || 'direct';
                myNodeId.value = initial.myNodeId || '';
                hasJobLockProvider.value = Boolean(initial.hasJobLockProvider);
                nodes.value = initial.nodes || [];
                currentNodeId.value = initial.node?.id || currentNodeId.value || myNodeId.value;
                if (initial.permissions) {
                    permissions.value = initial.permissions;
                }
                loading.value = false;

                if (permissions.value.canViewScheduler) {
                    const token = initial.token || await fetchToken();
                    startClients(token);
                }
            });

            onUnmounted(() => {
                window.removeEventListener('keydown', onEscapeKey);
                document.body.style.overflow = '';
                if (detailNodeTimer) clearTimeout(detailNodeTimer);
                if (bulkRefreshTimer) clearTimeout(bulkRefreshTimer);
                Object.values(dashboardNodeTimers).forEach((t) => clearTimeout(t));
                Object.values(pulseTimers).forEach((t) => clearTimeout(t));
            });

            return {
                loading,
                clusterMode,
                isGatewayMode,
                hasJobLockProvider,
                nodes,
                currentNodeId,
                permissions,
                viewMode,
                nodeSearch,
                connectionIndicator,
                filteredDashboardNodes,
                groupedNodeOptions,
                flatNodeOptions,
                dashboardNodeInfo,
                pulsingNodes,
                dashboardLogs,
                dashboardLogRef,
                dashboardAutoScroll,
                dashboardLogExpanded,
                dashboardLogPlaceholder,
                detailState,
                serviceLogs,
                summaryStats,
                bulkModalRef,
                bulkExcludeConsole,
                selectedBulkNodes,
                bulkServiceName,
                bulkTargetType,
                bulkTargetId,
                bulkAction,
                liveNodesForBulk,
                hasConsoleNodesForBulk,
                bulkNodeGroups,
                normalizeJobs,
                setServiceLogRef,
                ensureServiceLog,
                switchToDashboardView,
                switchToDetailView,
                onNodeSelectorChange,
                refreshAll,
                connectToNode,
                toggleState,
                toggleScheduleCollapse,
                isScheduleExpanded,
                onServiceLogScroll,
                clearServiceLog,
                toggleExpandServiceLog,
                clearClusterDashboardLog,
                toggleExpandClusterDashboardLog,
                isBulkNodeDisabled,
                isBulkGroupChecked,
                toggleBulkGroup,
                selectAllBulk,
                deselectAllBulk,
                onBulkExcludeConsoleChange,
                openBulkModal,
                executeBulkAction
            };
        },
        template: `
            <div v-if="loading" class="text-center py-5 text-muted">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div>
                Loading Scheduler Manager...
            </div>
            <div v-else-if="!permissions.canViewScheduler" class="alert alert-danger my-4">
                <h4 class="alert-heading"><i class="bi bi-exclamation-triangle-fill"></i> Access Denied</h4>
                <p class="mb-0">You do not have permission to access this page.</p>
            </div>
            <template v-else>
                <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-3 mb-3">
                    <div>
                        <div class="d-flex align-items-center gap-2 mb-1">
                            <h3 class="fw-bold mb-0">Scheduler Manager</h3>
                        </div>
                        <p class="text-muted mb-0 small">Monitor and control scheduled jobs across the cluster.</p>
                    </div>
                    <div class="d-flex flex-column align-items-end justify-content-end gap-1">
                        <div class="d-flex flex-nowrap align-items-center gap-2">
                            <span class="text-muted text-nowrap small">Cluster Mode:</span>
                            <span class="fw-bold text-primary">{{ (clusterMode || 'GATEWAY').toUpperCase() }}</span>
                        </div>
                        <div class="d-flex flex-nowrap align-items-center gap-2">
                            <span class="text-muted text-nowrap small">Distributed Lock:</span>
                            <span v-if="hasJobLockProvider" class="badge bg-success-subtle text-success border border-success-subtle">ENABLED</span>
                            <span v-else class="badge bg-secondary-subtle text-secondary border border-secondary-subtle">DISABLED</span>
                        </div>
                    </div>
                </div>

                <div class="card target-selector">
                    <div class="row align-items-center g-2 md-g-3">
                        <div class="col-auto">
                            <div class="btn-group btn-group-sm" role="group">
                                <button type="button"
                                        id="btn-view-dashboard"
                                        class="btn btn-outline-primary"
                                        :class="{ active: viewMode === 'dashboard' }"
                                        @click="switchToDashboardView">
                                    <i class="bi bi-grid-3x3-gap-fill me-1"></i> Dashboard
                                </button>
                                <button type="button"
                                        id="btn-view-detail"
                                        class="btn btn-outline-primary"
                                        :class="{ active: viewMode === 'detail' }"
                                        @click="switchToDetailView(currentNodeId)">
                                    <i class="bi bi-card-text me-1"></i> Detail View
                                </button>
                            </div>
                        </div>

                        <div v-show="viewMode === 'detail'" class="col-md-4 selector-item">
                            <select id="node-selector" v-model="currentNodeId" @change="onNodeSelectorChange" class="form-select form-select-sm">
                                <template v-if="isGatewayMode">
                                    <optgroup v-for="grp in groupedNodeOptions.optGroups" :key="grp.label" :label="grp.label">
                                        <option v-for="opt in grp.options"
                                                :key="opt.value"
                                                :value="opt.value"
                                                :class="{ 'text-danger': opt.isDead, 'text-secondary': !opt.isDead && opt.isUnsupported }">
                                            {{ opt.label }}
                                        </option>
                                    </optgroup>
                                    <option v-for="opt in groupedNodeOptions.noGroup"
                                            :key="opt.value"
                                            :value="opt.value"
                                            :class="{ 'text-danger': opt.isDead, 'text-secondary': !opt.isDead && opt.isUnsupported }">
                                        {{ opt.label }}
                                    </option>
                                </template>
                                <template v-else>
                                    <option v-for="opt in flatNodeOptions"
                                            :key="opt.value"
                                            :value="opt.value"
                                            :class="{ 'text-danger': opt.isDead, 'text-secondary': !opt.isDead && opt.isUnsupported }">
                                        {{ opt.label }}
                                    </option>
                                </template>
                            </select>
                        </div>

                        <div v-show="viewMode === 'dashboard'" class="col-md-4 node-search">
                            <div class="input-group input-group-sm">
                                <span class="input-group-text"><i class="bi bi-search"></i></span>
                                <input type="text" v-model="nodeSearch" id="node-search" class="form-control" placeholder="Search nodes...">
                                <button id="refresh-btn" class="btn btn-outline-secondary" type="button" title="Refresh node list & status" @click="refreshAll">
                                    <i class="bi bi-arrow-clockwise"></i>
                                </button>
                            </div>
                        </div>

                        <div class="col-auto">
                            <button id="bulk-ctrl-btn" type="button" class="btn btn-outline-warning btn-sm px-3" @click="openBulkModal">
                                <i class="bi bi-sliders me-1"></i> Bulk Control
                            </button>
                        </div>
                        <div class="col text-end text-nowrap">
                            <span id="connection-indicator" class="badge status-pill" :class="connectionIndicator.badgeClass">{{ connectionIndicator.text }}</span>
                        </div>
                    </div>
                </div>

                <!-- Summary Section -->
                <div class="row g-2 g-lg-3 mb-3">
                    <div class="col-sm-6 col-md-4 col-lg-3">
                        <div class="card shadow-sm p-3 d-flex flex-row flex-lg-column justify-content-between align-items-center">
                            <div class="small text-muted text-uppercase fw-bold">Active Schedules</div>
                            <div class="h3 fw-bold mb-0" id="stat-active-schedules">{{ summaryStats.activeSchedules }}</div>
                        </div>
                    </div>
                    <div class="col-sm-6 col-md-4 col-lg-3">
                        <div class="card shadow-sm p-3 d-flex flex-row flex-lg-column justify-content-between align-items-center">
                            <div class="small text-muted text-uppercase fw-bold">Active Jobs</div>
                            <div class="h3 fw-bold mb-0" id="stat-active-jobs">{{ summaryStats.activeJobs }}</div>
                        </div>
                    </div>
                    <div class="col-sm-6 col-md-4 col-lg-3">
                        <div class="card shadow-sm p-3 text-warning d-flex flex-row flex-lg-column justify-content-between align-items-center">
                            <div class="small text-uppercase fw-bold">Isolated Items</div>
                            <div class="h3 fw-bold mb-0" id="stat-isolated">{{ summaryStats.isolated }}</div>
                        </div>
                    </div>
                    <div class="col-sm-6 col-md-12 col-lg-3">
                        <div class="card shadow-sm p-3 text-info d-flex flex-row flex-lg-column justify-content-between align-items-center overflow-hidden">
                            <div class="small text-uppercase fw-bold text-nowrap me-2 me-lg-0">Target Node</div>
                            <div class="h3 fw-bold mb-0 text-truncate w-100 text-end text-lg-center" id="stat-current-node" :title="summaryStats.targetLabel">
                                {{ summaryStats.targetLabel }}
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Content Area -->
                <div id="scheduler-container">
                    <!-- Dashboard View -->
                    <div v-if="viewMode === 'dashboard'" id="dashboard-view-container">
                        <div class="control-panel">
                            <div class="d-flex justify-content-between align-items-center mb-2">
                                <span class="fw-bold text-uppercase small text-muted"><i class="bi bi-grid-fill me-1"></i> Cluster Nodes</span>
                                <span class="badge bg-secondary-subtle text-secondary border border-secondary-subtle" id="dashboard-node-count">{{ nodes.length }} Nodes</span>
                            </div>
                            <div id="left-column-scroll" class="left-column-scroll">
                                <div class="row g-2 mx-0" id="nodes-dashboard">
                                    <div v-if="nodes.length === 0" class="col-12 text-center py-5">
                                        <i class="bi bi-search fs-1 text-muted mb-3"></i>
                                        <h5 class="fw-bold">No nodes found</h5>
                                    </div>
                                    <div v-else-if="filteredDashboardNodes.length === 0" class="col-12 text-center py-5">
                                        <i class="bi bi-search fs-1 text-muted mb-3"></i>
                                        <h5 class="fw-bold">No nodes match your search</h5>
                                    </div>
                                    <div v-else v-for="n in filteredDashboardNodes" :key="n.id" class="col-12 node-card-wrapper px-0 py-1">
                                        <div class="card node-grid-card shadow-sm p-3 h-100"
                                             :class="{ 'log-pulsing': pulsingNodes[n.id] }"
                                             @click="switchToDetailView(n.id)">
                                            <div class="d-flex justify-content-between align-items-center mb-1">
                                                <div class="d-flex align-items-center gap-1 text-truncate" style="max-width: 70%;">
                                                    <h6 class="fw-bold mb-0 text-truncate" :title="n.title || n.id">{{ n.title || n.id }}</h6>
                                                </div>
                                                <div class="d-flex align-items-center">
                                                    <span class="status-led"
                                                          :class="{
                                                              live: dashboardNodeInfo[n.id]?.state === 'live',
                                                              dead: dashboardNodeInfo[n.id]?.state === 'dead',
                                                              connecting: !dashboardNodeInfo[n.id] || dashboardNodeInfo[n.id]?.state === 'connecting',
                                                              'bg-secondary': dashboardNodeInfo[n.id]?.state === 'unsupported',
                                                              'log-flash': pulsingNodes[n.id]
                                                          }"></span>
                                                    <span class="small fw-semibold text-uppercase"
                                                          :class="{
                                                              'text-success': dashboardNodeInfo[n.id]?.state === 'live',
                                                              'text-danger': dashboardNodeInfo[n.id]?.state === 'dead',
                                                              'text-secondary': dashboardNodeInfo[n.id]?.state === 'unsupported',
                                                              'text-muted': !dashboardNodeInfo[n.id] || dashboardNodeInfo[n.id]?.state === 'connecting'
                                                          }">
                                                        {{ dashboardNodeInfo[n.id]?.state === 'live' ? 'LIVE' : (dashboardNodeInfo[n.id]?.state === 'dead' ? 'DEAD' : (dashboardNodeInfo[n.id]?.state === 'unsupported' ? 'N/A' : 'CONNECTING...')) }}
                                                    </span>
                                                </div>
                                            </div>
                                            <div class="d-flex justify-content-between align-items-center mb-1">
                                                <span class="badge bg-secondary font-monospace">{{ n.id }}</span>
                                                <span v-if="n.console" class="badge bg-info-subtle text-info-emphasis border border-info-subtle">Console</span>
                                            </div>
                                            <div v-if="dashboardNodeInfo[n.id]?.state === 'dead'">
                                                <p class="text-danger small mb-0 pt-1"><i class="bi bi-x-circle me-1"></i> Node Offline</p>
                                            </div>
                                            <div v-else-if="dashboardNodeInfo[n.id]?.state === 'unsupported'">
                                                <p class="text-muted small mb-0 pt-1"><i class="bi bi-dash-circle me-1"></i> Scheduler Not Active</p>
                                            </div>
                                            <div v-else-if="dashboardNodeInfo[n.id]?.state === 'live'">
                                                <div class="row g-0 text-center border-top pt-2 mt-2">
                                                    <div class="col-4 border-end">
                                                        <div class="text-muted" style="font-size: 0.65rem; text-transform: uppercase;">Schedules</div>
                                                        <div class="fw-bold text-primary">{{ dashboardNodeInfo[n.id].activeSchedules }}/{{ dashboardNodeInfo[n.id].totalSchedules }}</div>
                                                    </div>
                                                    <div class="col-4 border-end">
                                                        <div class="text-muted" style="font-size: 0.65rem; text-transform: uppercase;">Active Jobs</div>
                                                        <div class="fw-bold text-success">{{ dashboardNodeInfo[n.id].activeJobs }}</div>
                                                    </div>
                                                    <div class="col-4">
                                                        <div class="text-muted" style="font-size: 0.65rem; text-transform: uppercase;">Isolated</div>
                                                        <div class="fw-bold" :class="dashboardNodeInfo[n.id].isolatedItems > 0 ? 'text-warning' : 'text-muted'">
                                                            {{ dashboardNodeInfo[n.id].isolatedItems }}
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                            <div v-else class="d-flex justify-content-between text-muted small pt-1">
                                                <span class="spinner-border spinner-border-sm text-primary"></span>
                                                <span>Loading scheduler...</span>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div class="terminal-panel">
                            <div class="card overflow-hidden flex-grow-1 right-column-scroll">
                                <div id="log-wrapper-cluster-dashboard" class="log-wrapper h-100 d-flex flex-column" :class="{ expanded: dashboardLogExpanded }">
                                    <div class="log-header">
                                        <span class="log-title"><i class="bi bi-terminal-fill me-2 text-primary"></i>Live Cluster Logs <span class="d-none d-sm-inline">(All Nodes)</span></span>
                                        <div class="d-flex align-items-center gap-2 gap-sm-3 ms-auto">
                                            <button type="button" class="btn btn-link btn-xs text-secondary p-0 text-decoration-none" @click="clearClusterDashboardLog" title="Clear Logs">
                                                <i class="bi bi-trash3"></i> <span class="d-none d-sm-inline">Clear</span>
                                            </button>
                                            <button type="button" class="btn btn-link btn-xs text-secondary p-0 text-decoration-none expand-btn" @click="toggleExpandClusterDashboardLog" title="Toggle Fullscreen Expand">
                                                <i class="bi" :class="dashboardLogExpanded ? 'bi-arrows-angle-contract' : 'bi-arrows-angle-expand'"></i>
                                                <span class="d-none d-sm-inline">{{ dashboardLogExpanded ? ' Collapse' : ' Expand' }}</span>
                                            </button>
                                            <div class="form-check form-check-inline m-0 d-flex align-items-center">
                                                <input class="form-check-input me-1 me-sm-2" type="checkbox" id="auto-scroll-cluster-dashboard" v-model="dashboardAutoScroll" style="cursor:pointer" title="Auto-scroll">
                                                <label class="form-check-label text-secondary d-none d-md-inline" for="auto-scroll-cluster-dashboard" style="cursor:pointer; font-size: 0.75rem;">Auto-scroll</label>
                                            </div>
                                        </div>
                                    </div>
                                    <div ref="dashboardLogRef" id="log-viewer-cluster-dashboard" class="log-container flex-grow-1">
                                        <div v-if="dashboardLogs.length === 0" class="text-muted fst-italic">{{ dashboardLogPlaceholder }}</div>
                                        <div v-else v-for="(item, idx) in dashboardLogs" :key="idx" class="log-line">
                                            <span class="badge bg-secondary me-1">{{ item.nodeId }}</span>
                                            <span v-if="item.owner" class="badge bg-body-tertiary text-body-secondary me-2">{{ item.owner }}</span>
                                            <span>{{ item.text }}</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Detail View -->
                    <template v-else>
                        <div v-if="detailState.status === 'loading'" class="text-center py-5">
                            <div class="spinner-border text-primary"></div>
                            <p class="mt-2 text-muted">Fetching data from {{ currentNodeId }}...</p>
                        </div>
                        <div v-else-if="detailState.status === 'dead'" class="text-center py-5">
                            <i class="bi bi-exclamation-triangle fs-1 text-danger mb-3"></i>
                            <h5 class="fw-bold">Node Unreachable</h5>
                            <p class="text-muted">The target node <strong>{{ currentNodeId }}</strong> is currently in DEAD state.</p>
                            <button type="button" class="btn btn-sm btn-outline-primary mt-2" @click="connectToNode(currentNodeId, true)">
                                <i class="bi bi-arrow-clockwise me-1"></i> Try Again
                            </button>
                        </div>
                        <div v-else-if="detailState.status === 'unsupported'" class="text-center py-5">
                            <i class="bi bi-dash-circle fs-1 text-secondary mb-3"></i>
                            <h5 class="fw-bold">Scheduler Management Not Available</h5>
                            <p class="text-muted">The node <strong>{{ currentNodeId }}</strong> does not have an active Scheduler Manager service.</p>
                            <button type="button" class="btn btn-sm btn-outline-secondary mt-2" @click="connectToNode(currentNodeId, true)">
                                <i class="bi bi-arrow-clockwise me-1"></i> Retry
                            </button>
                        </div>
                        <div v-else-if="detailState.status === 'empty'" class="text-center py-5">
                            <i class="bi bi-info-circle fs-1 text-info mb-3"></i>
                            <h5 class="fw-bold">No Active Services</h5>
                            <p class="text-muted">No active services or schedulers found on this node. They might still be starting up.</p>
                            <button type="button" class="btn btn-sm btn-outline-primary mt-2" @click="connectToNode(currentNodeId, true)">
                                <i class="bi bi-arrow-clockwise me-1"></i> Try Again
                            </button>
                        </div>
                        <template v-else>
                            <div v-for="service in detailState.services" :key="service.serviceName" class="card scheduler-card shadow-sm overflow-hidden mt-3">
                                <div class="service-header d-flex align-items-center gap-3 px-3 py-2">
                                    <i class="bi bi-gear-wide-connected fs-4 text-primary d-none d-md-block"></i>
                                    <div>
                                        <h5 class="fw-bold mb-0 fs-sm-6">{{ service.serviceName }}</h5>
                                        <small class="text-muted">Context: {{ service.contextName }}</small>
                                    </div>
                                </div>
                                <div class="table-responsive">
                                    <table class="table text-nowrap mb-0">
                                        <thead>
                                            <tr>
                                                <th style="width: 50px;"></th>
                                                <th>Schedule ID</th>
                                                <th>Trigger / Expression</th>
                                                <th class="text-center">Status</th>
                                                <th class="text-end" style="width: 150px;">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            <tr v-if="!service.schedules || service.schedules.length === 0">
                                                <td colspan="5" class="text-center text-muted py-4">No schedules defined in this service.</td>
                                            </tr>
                                            <template v-else v-for="schedule in service.schedules" :key="schedule.id">
                                                <tr class="schedule-row">
                                                    <td class="text-center">
                                                        <button class="btn btn-link btn-sm p-0 text-decoration-none" type="button" @click="toggleScheduleCollapse(service.serviceName, schedule.id)">
                                                            <i class="bi" :class="isScheduleExpanded(service.serviceName, schedule.id) ? 'bi-chevron-up' : 'bi-chevron-down'"></i>
                                                        </button>
                                                    </td>
                                                    <td class="fw-medium">
                                                        <i v-if="schedule.isolated" class="bi bi-lock-fill isolated-icon me-1" title="Isolated"></i>
                                                        {{ schedule.id }}
                                                    </td>
                                                    <td>
                                                        <code class="small px-2 py-1 bg-body-tertiary border border-secondary-subtle rounded">
                                                            {{ schedule.scheduler?.trigger?.expression?.expression || schedule.scheduler?.trigger?.type || 'N/A' }}
                                                        </code>
                                                    </td>
                                                    <td class="text-center">
                                                        <span class="badge status-pill status-badge" :class="!schedule.disabled ? 'text-bg-success' : 'text-bg-danger'">
                                                            {{ !schedule.disabled ? 'ACTIVE' : 'DISABLED' }}
                                                        </span>
                                                    </td>
                                                    <td class="text-end">
                                                        <div class="form-check form-switch d-inline-block">
                                                            <input class="form-check-input"
                                                                   type="checkbox"
                                                                   role="switch"
                                                                   :checked="!schedule.disabled"
                                                                   :disabled="schedule.isolated"
                                                                   @change="toggleState(service.serviceName, 'schedule', schedule.id, $event.target.checked)">
                                                        </div>
                                                    </td>
                                                </tr>
                                                <tr v-show="isScheduleExpanded(service.serviceName, schedule.id)">
                                                    <td colspan="5" class="p-0">
                                                        <div class="px-3 py-1">
                                                            <div class="job-table p-3">
                                                                <div class="small fw-bold text-muted mb-2 text-uppercase">Jobs in this Schedule</div>
                                                                <div class="list-group list-group-flush border-top border-bottom">
                                                                    <div v-for="job in normalizeJobs(schedule.job)"
                                                                         :key="job.translet"
                                                                         class="list-group-item d-flex justify-content-between align-items-center bg-transparent border-0 px-0 py-2">
                                                                        <div class="d-flex align-items-center gap-2">
                                                                            <i class="bi bi-play-circle small" :class="(!job.disabled && !schedule.disabled) ? 'text-success' : 'text-muted'"></i>
                                                                            <span :class="{ 'text-muted': !(!job.disabled && !schedule.disabled) }">{{ job.translet }}</span>
                                                                            <i v-if="job.isolated" class="bi bi-lock-fill isolated-icon small" title="Isolated"></i>
                                                                        </div>
                                                                        <div class="form-check form-switch">
                                                                            <input class="form-check-input"
                                                                                   type="checkbox"
                                                                                   role="switch"
                                                                                   :checked="!job.disabled"
                                                                                   :disabled="job.isolated || schedule.isolated"
                                                                                   @change="toggleState(service.serviceName, 'job', job.translet, $event.target.checked)">
                                                                        </div>
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </td>
                                                </tr>
                                            </template>
                                        </tbody>
                                    </table>
                                </div>

                                <div v-if="service.schedules && service.schedules.length > 0 && service.loggingGroup"
                                     class="log-wrapper"
                                     :class="{ expanded: ensureServiceLog(service.loggingGroup).expanded }">
                                    <div class="log-header">
                                        <span class="log-title"><i class="bi bi-terminal me-2"></i>Live Scheduler Logs</span>
                                        <div class="d-flex align-items-center gap-2 gap-sm-3 ms-auto">
                                            <button type="button" class="btn btn-link btn-xs text-secondary p-0 text-decoration-none" @click="clearServiceLog(service.loggingGroup)" title="Clear Logs">
                                                <i class="bi bi-trash3"></i> <span class="d-none d-sm-inline">Clear</span>
                                            </button>
                                            <button type="button" class="btn btn-link btn-xs text-secondary p-0 text-decoration-none expand-btn" @click="toggleExpandServiceLog(service.loggingGroup)" title="Toggle Fullscreen Expand">
                                                <i class="bi" :class="ensureServiceLog(service.loggingGroup).expanded ? 'bi-arrows-angle-contract' : 'bi-arrows-angle-expand'"></i>
                                                <span class="d-none d-sm-inline">{{ ensureServiceLog(service.loggingGroup).expanded ? ' Collapse' : ' Expand' }}</span>
                                            </button>
                                            <div class="form-check form-check-inline m-0 d-flex align-items-center">
                                                <input class="form-check-input me-1 me-sm-2"
                                                       type="checkbox"
                                                       :id="'auto-scroll-' + service.loggingGroup"
                                                       v-model="ensureServiceLog(service.loggingGroup).autoScroll"
                                                       style="cursor:pointer"
                                                       title="Auto-scroll">
                                                <label class="form-check-label text-secondary d-none d-md-inline" :for="'auto-scroll-' + service.loggingGroup" style="cursor:pointer; font-size: 0.75rem;">Auto-scroll</label>
                                            </div>
                                        </div>
                                    </div>
                                    <div :ref="setServiceLogRef(service.loggingGroup)"
                                         class="log-container"
                                         @scroll="onServiceLogScroll(service.loggingGroup)">
                                        <div v-if="ensureServiceLog(service.loggingGroup).loading" class="loading-logs text-info small fst-italic py-2">
                                            <i class="bi bi-arrow-up-circle me-2"></i>Loading previous logs...
                                        </div>
                                        <div v-if="ensureServiceLog(service.loggingGroup).lines.length === 0 && !ensureServiceLog(service.loggingGroup).loading" class="text-muted fst-italic">
                                            {{ ensureServiceLog(service.loggingGroup).cleared ? 'Log cleared.' : 'Waiting for logs...' }}
                                        </div>
                                        <div v-for="(line, lIdx) in ensureServiceLog(service.loggingGroup).lines" :key="lIdx" class="log-line">{{ line }}</div>
                                    </div>
                                </div>
                            </div>
                        </template>
                    </template>
                </div>

                <!-- Bulk Control Modal -->
                <div ref="bulkModalRef" class="modal fade" id="bulkControlModal" tabindex="-1" aria-labelledby="bulkControlModalLabel" aria-hidden="true">
                    <div class="modal-dialog modal-lg">
                        <div class="modal-content text-start">
                            <div class="modal-header">
                                <h5 class="modal-title fw-bold" id="bulkControlModalLabel">
                                    <i class="bi bi-sliders text-warning me-2"></i>Cluster Bulk Control
                                </h5>
                                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                            </div>
                            <div class="modal-body">
                                <form id="bulk-control-form" @submit.prevent>
                                    <div class="mb-3">
                                        <div class="d-flex justify-content-between align-items-center mb-1">
                                            <label class="form-label fw-semibold small text-muted text-uppercase mb-0">1. Select Target Nodes</label>
                                            <div class="d-flex align-items-center gap-2">
                                                <div v-if="hasConsoleNodesForBulk" class="form-check form-check-inline mb-0 small">
                                                    <input class="form-check-input"
                                                           type="checkbox"
                                                           id="bulk-exclude-console"
                                                           v-model="bulkExcludeConsole"
                                                           @change="onBulkExcludeConsoleChange">
                                                    <label class="form-check-label small fw-medium text-secondary" for="bulk-exclude-console">
                                                        Exclude Console
                                                    </label>
                                                </div>
                                                <button type="button" class="btn btn-link btn-xs text-decoration-none p-0" @click="selectAllBulk">Select All</button>
                                                <button type="button" class="btn btn-link btn-xs text-decoration-none p-0 text-secondary" @click="deselectAllBulk">Deselect All</button>
                                            </div>
                                        </div>
                                        <div class="border rounded p-2 bg-body-tertiary" id="bulk-node-list" style="max-height: 200px; overflow-y: auto;">
                                            <div v-if="liveNodesForBulk.length === 0" class="text-muted small p-2">No live nodes available.</div>
                                            <div v-else v-for="grp in bulkNodeGroups" :key="grp.name" class="mb-2">
                                                <div class="form-check fw-bold small text-primary ps-2 pe-2 py-1 bg-body rounded mb-1 border-bottom">
                                                    <input class="form-check-input ms-0 me-2"
                                                           type="checkbox"
                                                           :id="'chk-group-' + grp.name"
                                                           :checked="isBulkGroupChecked(grp.items)"
                                                           @change="toggleBulkGroup(grp.items, $event.target.checked)">
                                                    <label class="form-check-label" :for="'chk-group-' + grp.name">
                                                        <i class="bi bi-folder2-open me-1"></i>{{ grp.name }}
                                                    </label>
                                                </div>
                                                <div class="ms-2">
                                                    <div v-for="n in grp.items"
                                                         :key="n.id"
                                                         class="form-check text-start ps-4 py-1 bulk-node-row"
                                                         :class="{ 'opacity-50': isBulkNodeDisabled(n) }">
                                                        <input class="form-check-input"
                                                               type="checkbox"
                                                               :value="n.id"
                                                               :id="'chk-' + n.id"
                                                               v-model="selectedBulkNodes"
                                                               :disabled="isBulkNodeDisabled(n)">
                                                        <label class="form-check-label small" :for="'chk-' + n.id">
                                                            {{ n.title ? n.title + ' (' + n.id + ')' : n.id }}
                                                            <span v-if="n.console" class="badge bg-info-subtle text-info-emphasis border border-info-subtle ms-1">Console</span>
                                                            <span v-if="n.hasSchedulerManager === false" class="badge bg-secondary-subtle text-secondary border border-secondary-subtle ms-1">NO SCHEDULER</span>
                                                            <span v-if="isBulkNodeDisabled(n)" class="text-muted ms-1 small" style="font-size:0.75rem;">
                                                                {{ n.hasSchedulerManager === false ? '(No Scheduler Manager)' : '(Console Node)' }}
                                                            </span>
                                                        </label>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="row g-2 mb-3">
                                        <div class="col-md-6">
                                            <label for="bulk-service-name" class="form-label fw-semibold small text-muted text-uppercase">2. Service Name <span class="fw-normal text-lowercase text-muted">(optional)</span></label>
                                            <input type="text" v-model="bulkServiceName" id="bulk-service-name" class="form-control form-control-sm" placeholder="Leave empty to match across all services">
                                        </div>
                                        <div class="col-md-6">
                                            <label for="bulk-target-id" class="form-label fw-semibold small text-muted text-uppercase">
                                                {{ bulkTargetType === 'schedule' ? '3. Schedule ID' : '3. Job Name (Translet)' }}
                                            </label>
                                            <input type="text"
                                                   v-model="bulkTargetId"
                                                   id="bulk-target-id"
                                                   class="form-control form-control-sm"
                                                   :placeholder="bulkTargetType === 'schedule' ? 'e.g. SyncBackupSchedule' : 'e.g. cleanTempFiles'"
                                                   required>
                                        </div>
                                    </div>
                                    <div class="mb-3">
                                        <label class="form-label fw-semibold small text-muted text-uppercase mb-1">Target Item Type</label>
                                        <div class="d-flex gap-3">
                                            <div class="form-check">
                                                <input class="form-check-input" type="radio" name="bulkTargetType" id="bulkTypeSchedule" value="schedule" v-model="bulkTargetType">
                                                <label class="form-check-label small fw-medium" for="bulkTypeSchedule">Schedule</label>
                                            </div>
                                            <div class="form-check">
                                                <input class="form-check-input" type="radio" name="bulkTargetType" id="bulkTypeJob" value="job" v-model="bulkTargetType">
                                                <label class="form-check-label small fw-medium" for="bulkTypeJob">Job (Translet)</label>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="mb-3">
                                        <label class="form-label fw-semibold small text-muted text-uppercase mb-2">4. Action</label>
                                        <div class="row g-2">
                                            <div class="col-sm-6">
                                                <label class="card h-100 p-2 action-card rounded-3 shadow-none" for="bulkActionEnable">
                                                    <div class="d-flex align-items-start gap-2">
                                                        <input class="form-check-input mt-1 flex-shrink-0" type="radio" name="bulkAction" id="bulkActionEnable" value="bulkEnable" v-model="bulkAction">
                                                        <div class="flex-grow-1">
                                                            <div class="fw-bold text-success small d-flex align-items-center gap-1 mb-1">
                                                                <i class="bi bi-play-circle-fill"></i> ENABLE
                                                            </div>
                                                            <div class="text-muted" style="font-size: 0.75rem; line-height: 1.35;">
                                                                Enable and resume triggers or jobs across selected target nodes.
                                                            </div>
                                                        </div>
                                                    </div>
                                                </label>
                                            </div>
                                            <div class="col-sm-6">
                                                <label class="card h-100 p-2 action-card rounded-3 shadow-none" for="bulkActionDisable">
                                                    <div class="d-flex align-items-start gap-2">
                                                        <input class="form-check-input mt-1 flex-shrink-0" type="radio" name="bulkAction" id="bulkActionDisable" value="bulkDisable" v-model="bulkAction">
                                                        <div class="flex-grow-1">
                                                            <div class="fw-bold text-danger small d-flex align-items-center gap-1 mb-1">
                                                                <i class="bi bi-pause-circle-fill"></i> DISABLE
                                                            </div>
                                                            <div class="text-muted" style="font-size: 0.75rem; line-height: 1.35;">
                                                                Pause and temporarily stop triggers or jobs from firing on target nodes.
                                                            </div>
                                                        </div>
                                                    </div>
                                                </label>
                                            </div>
                                        </div>
                                    </div>
                                </form>
                            </div>
                            <div class="modal-footer">
                                <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Close</button>
                                <button type="button" id="execute-bulk-btn" class="btn btn-primary btn-sm px-4" @click="executeBulkAction">Execute Action</button>
                            </div>
                        </div>
                    </div>
                </div>
            </template>
        `
    });

    app.mount(container);

    return () => {
        app.unmount();
    };
}
