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
    title: 'Build & Deployment',
    group: 'cluster-menu',
    groupLabel: 'Cluster',
    style: 'build-page'
};

const SCRIPT_PIPELINE_MAP = {
    '5-pull_build_deploy.sh': {
        title: 'Full Build & Deploy',
        desc: 'Fetch latest commits from Git, execute Maven compile & package, and deploy config/webapps.',
        steps: [
            { icon: 'bi-cloud-arrow-down-fill', name: '1. Git Pull' },
            { icon: 'bi-gear-fill', name: '2. Maven Build' },
            { icon: 'bi-sliders', name: '3. Config Deploy' },
            { icon: 'bi-window-desktop', name: '4. Webapps Deploy' }
        ]
    },
    '6-pull_deploy.sh': {
        title: 'Fast Deploy (No Rebuild)',
        desc: 'Fetch latest source from Git and deploy directly without Maven compile step.',
        steps: [
            { icon: 'bi-cloud-arrow-down-fill', name: '1. Git Pull' },
            { icon: 'bi-sliders', name: '3. Config Deploy' },
            { icon: 'bi-window-desktop', name: '4. Webapps Deploy' }
        ]
    },
    '1-pull.sh': {
        title: 'Git Pull Only',
        desc: 'Pull latest commits and revisions from target Git remote repository.',
        steps: [
            { icon: 'bi-cloud-arrow-down-fill', name: '1. Git Pull' }
        ]
    },
    '2-build.sh': {
        title: 'Maven Build Only',
        desc: 'Compile source files and build deployment artifacts using Maven.',
        steps: [
            { icon: 'bi-gear-fill', name: '2. Maven Build' }
        ]
    },
    '3-deploy_config.sh': {
        title: 'Deploy Config Only',
        desc: 'Deploy updated configuration files to target node app/config directory.',
        steps: [
            { icon: 'bi-sliders', name: '3. Config Deploy' }
        ]
    },
    '4-deploy_webapps.sh': {
        title: 'Deploy Webapps Only',
        desc: 'Deploy web applications and static assets to app/webapps directory.',
        steps: [
            { icon: 'bi-window-desktop', name: '4. Webapps Deploy' }
        ]
    },
    '7-pull_deploy_config_only.sh': {
        title: 'Pull & Deploy Config Only',
        desc: 'Fetch latest changes and deploy configuration files only.',
        steps: [
            { icon: 'bi-cloud-arrow-down-fill', name: '1. Git Pull' },
            { icon: 'bi-sliders', name: '3. Config Deploy' }
        ]
    },
    '8-pull_deploy_webapps_only.sh': {
        title: 'Pull & Deploy Webapps Only',
        desc: 'Fetch latest changes and deploy web application assets only.',
        steps: [
            { icon: 'bi-cloud-arrow-down-fill', name: '1. Git Pull' },
            { icon: 'bi-window-desktop', name: '4. Webapps Deploy' }
        ]
    },
    '9-pull_deploy_config_webapps_only.sh': {
        title: 'Pull & Deploy Config + Webapps',
        desc: 'Fetch latest changes and deploy both configs and webapps (without build).',
        steps: [
            { icon: 'bi-cloud-arrow-down-fill', name: '1. Git Pull' },
            { icon: 'bi-sliders', name: '3. Config Deploy' },
            { icon: 'bi-window-desktop', name: '4. Webapps Deploy' }
        ]
    }
};

const ANSI_STRIP_REGEX = new RegExp('\\u001b\\[[0-9;?]*[a-zA-Z]', 'g');
const ANSI_COLOR_REGEX = new RegExp('\\u001b\\[([0-9;]*)m', 'g');

const ANSI_COLOR_STYLES = {
    '1': 'font-weight:bold',
    '2': 'opacity:0.8',
    '3': 'font-style:italic',
    '4': 'text-decoration:underline',
    '30': 'color:#6e7681',
    '31': 'color:#f85149',
    '32': 'color:#3fb950',
    '33': 'color:#d29922',
    '34': 'color:#58a6ff',
    '35': 'color:#bc8cff',
    '36': 'color:#39c5cf',
    '37': 'color:#e6edf3',
    '90': 'color:#8b949e',
    '91': 'color:#ff7b72',
    '92': 'color:#56d364',
    '93': 'color:#e3b341',
    '94': 'color:#79c0ff',
    '95': 'color:#d2a8ff',
    '96': 'color:#56d4dd',
    '97': 'color:#ffffff'
};

function stripAnsi(text) {
    return String(text || '').replace(ANSI_STRIP_REGEX, '');
}

function ansiToHtml(text) {
    if (!text) return '';

    let str = String(text)
        .replace(/\r/g, '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    let openSpans = 0;
    str = str.replace(ANSI_COLOR_REGEX, (_, codeStr) => {
        let tags = '';
        if (!codeStr || codeStr === '0') {
            if (openSpans > 0) {
                tags += '</span>'.repeat(openSpans);
                openSpans = 0;
            }
            return tags;
        }

        const styles = [];
        for (const code of codeStr.split(';')) {
            if (code === '0') {
                if (openSpans > 0) {
                    tags += '</span>'.repeat(openSpans);
                    openSpans = 0;
                }
            } else if (ANSI_COLOR_STYLES[code]) {
                styles.push(ANSI_COLOR_STYLES[code]);
            }
        }

        if (styles.length > 0) {
            openSpans++;
            tags += `<span style="${styles.join(';')};">`;
        }
        return tags;
    });

    if (openSpans > 0) {
        str += '</span>'.repeat(openSpans);
    }

    return str.replace(ANSI_STRIP_REGEX, '');
}

function classifyLineType(text, explicitType = '') {
    if (explicitType) return explicitType;
    const cleanText = stripAnsi(String(text).replace(/\r/g, ''));
    if (cleanText.includes('[BUILD STARTED]') || cleanText.includes('[BUILD CANCELLED]') || cleanText.includes('[DAEMON LOG]')) {
        return 'info';
    }
    if (cleanText.includes('[SUCCESS]') || cleanText.includes('BUILD SUCCESS') || cleanText.includes('[BUILD SUCCESS]')) {
        return 'success';
    }
    if (cleanText.includes('[ERROR]') || cleanText.includes('BUILD FAILURE') || cleanText.includes('[BUILD FAILED]') || cleanText.includes('[FAILED]') || cleanText.includes('[BUILD ERROR]')) {
        return 'error';
    }
    if (cleanText.includes('[WARN]') || cleanText.includes('[WARNING]') || cleanText.includes('[BUILD LOCK]') || cleanText.includes('[BUILD TIMEOUT]')) {
        return 'warn';
    }
    return '';
}

function getBadgeClass(status) {
    switch (status) {
        case 'RUNNING': return 'bg-primary';
        case 'PENDING': return 'bg-warning';
        case 'SUCCESS': return 'bg-success';
        case 'FAILED':
        case 'TIMEOUT': return 'bg-danger';
        case 'CANCELLED': return 'bg-warning';
        default: return 'bg-secondary';
    }
}

function formatLogTimestamp(isoString) {
    if (!isoString) return '';
    try {
        if (typeof dayjs === 'function') {
            const d = dayjs(isoString);
            return d.isValid() ? d.format('YYYY-MM-DD HH:mm:ss') : String(isoString);
        }
        return String(isoString);
    } catch {
        return String(isoString);
    }
}

function formatDateTimeSafe(val) {
    if (!val) return '-';
    if (typeof window.formatDateTime === 'function') {
        return window.formatDateTime(val);
    }
    return formatLogTimestamp(val) || '-';
}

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

export function mount(container, routeContext) {
    const basePath = routeContext.basePath || '';

    const app = createApp({
        setup() {
            const { fetchToken, connectClient } = useConsoleClient(basePath);

            const loading = ref(true);
            const clusterMode = ref('');
            const nodes = ref([]);
            const myNodeId = ref('');
            const initialNodeId = ref(routeContext.query?.nodeId || '');
            const targetExecutionId = ref(routeContext.query?.executionId || '');
            const permissions = ref({
                canViewBuild: true,
                canExecute: false,
                canShowExecuteControls: false,
                isDemo: false
            });

            const targetType = ref('services');
            const targetValue = ref('');
            const selectedNodeId = ref('');
            const selectedGroupId = ref('');

            const scriptName = ref('5-pull_build_deploy.sh');
            const branch = ref('');

            const activeTab = ref('__all__');
            const activeTargetNodes = ref([]);
            const nodeExecutions = reactive({});
            const allLogs = ref([]);
            const currentExecutionId = ref(null);

            const terminalBodyRef = ref(null);
            const autoScroll = ref(true);
            const showLineNumbers = ref(true);
            const wordWrap = ref(true);

            const connectionStatus = ref({
                text: 'CONNECTING...',
                badgeClass: 'bg-secondary'
            });

            let wsClient = null;
            let lastHandledErrorKey = null;
            let executionStartTime = null;
            let durationTicker = null;
            const liveDurationStr = ref(null);

            const ensureNode = (nodeId) => {
                const nid = nodeId || 'unknown';
                if (!nodeExecutions[nid]) {
                    nodeExecutions[nid] = {
                        nodeId: nid,
                        executionId: null,
                        status: 'IDLE',
                        gitBranch: '-',
                        gitCommitBefore: '-',
                        gitCommitAfter: '-',
                        startedAt: null,
                        durationMs: null,
                        exitCode: null,
                        error: null,
                        logs: []
                    };
                }
                return nodeExecutions[nid];
            };

            const updateUrl = (nodeId) => {
                const url = new URL(window.location.href);
                if (nodeId) {
                    url.searchParams.set('nodeId', nodeId);
                } else {
                    url.searchParams.delete('nodeId');
                }
                window.history.replaceState(window.history.state || {}, '', url);
            };

            const availableGroups = computed(() => {
                return [...new Set(nodes.value.map((n) => n.group).filter(Boolean))];
            });

            const nodeOptions = computed(() => {
                const opts = nodes.value.map((n) => {
                    let label = `${n.title} (${n.id})`;
                    if (n.console) label += ' [Console]';
                    const isDead = n.status && n.status.toUpperCase() === 'DEAD';
                    if (isDead) label += ' [DEAD]';
                    return { value: n.id, label, isDead, isHistory: false };
                });

                const targetId = selectedNodeId.value || initialNodeId.value || myNodeId.value;
                if (targetId && targetId !== myNodeId.value && !nodes.value.some((n) => n.id === targetId)) {
                    opts.push({
                        value: targetId,
                        label: `${targetId} [Offline / History]`,
                        isDead: true,
                        isHistory: true
                    });
                }
                return opts;
            });

            const targetCheck = computed(() => {
                const type = targetType.value;
                const val = targetValue.value;

                if (type === 'node') {
                    const targetId = val || selectedNodeId.value || initialNodeId.value || myNodeId.value;
                    if (!targetId) {
                        return { executable: false, reason: 'No target node selected.' };
                    }
                    const matched = nodes.value.find((n) => n.id === targetId);
                    if (!matched) {
                        return { executable: false, reason: `Node '${targetId}' is offline or does not exist in the cluster.` };
                    }
                    if (matched.status && matched.status.toUpperCase() === 'DEAD') {
                        return { executable: false, reason: `Node '${targetId}' is currently offline (DEAD).` };
                    }
                    return { executable: true, targetId };
                }
                if (type === 'services') {
                    const serviceNodes = nodes.value.filter((n) => !n.console && (!n.status || n.status.toUpperCase() !== 'DEAD'));
                    if (serviceNodes.length === 0) {
                        return { executable: false, reason: 'No active service nodes found in the cluster.' };
                    }
                    return { executable: true };
                }
                if (type === 'all') {
                    const liveNodes = nodes.value.filter((n) => !n.status || n.status.toUpperCase() !== 'DEAD');
                    if (liveNodes.length === 0) {
                        return { executable: false, reason: 'No active nodes found in the cluster.' };
                    }
                    return { executable: true };
                }
                if (type === 'group') {
                    if (!val) {
                        return { executable: false, reason: 'No node group selected.' };
                    }
                    const groupNodes = nodes.value.filter((n) => n.group === val && (!n.status || n.status.toUpperCase() !== 'DEAD'));
                    if (groupNodes.length === 0) {
                        return { executable: false, reason: `No active nodes found in group '${val}'.` };
                    }
                    return { executable: true };
                }
                return { executable: true };
            });

            const currentPipeline = computed(() => SCRIPT_PIPELINE_MAP[scriptName.value] || null);

            const tabNodeIds = computed(() => {
                return activeTargetNodes.value.length > 0
                    ? activeTargetNodes.value
                    : nodes.value.map((n) => n.id);
            });

            const isMultiNodeTab = computed(() => tabNodeIds.value.length > 1);

            const summaryNodeIds = computed(() => {
                return activeTargetNodes.value.length > 0
                    ? activeTargetNodes.value
                    : Object.keys(nodeExecutions);
            });

            const anyExecutionActive = computed(() => {
                return summaryNodeIds.value.some((nid) => {
                    const exec = nodeExecutions[nid];
                    return exec && (exec.status === 'RUNNING' || exec.status === 'PENDING');
                });
            });

            const overallStatus = computed(() => {
                const ids = summaryNodeIds.value;
                let hasRunning = false;
                let hasFailed = false;
                let hasCancelled = false;
                let allSuccess = ids.length > 0;

                for (const nid of ids) {
                    const st = (nodeExecutions[nid] && nodeExecutions[nid].status) || 'IDLE';
                    if (st === 'RUNNING' || st === 'PENDING') hasRunning = true;
                    if (st === 'FAILED' || st === 'TIMEOUT') hasFailed = true;
                    if (st === 'CANCELLED') hasCancelled = true;
                    if (st !== 'SUCCESS') allSuccess = false;
                }

                if (hasRunning) return 'RUNNING';
                if (hasFailed) return 'FAILED';
                if (hasCancelled) return 'CANCELLED';
                if (allSuccess) return 'SUCCESS';
                return 'IDLE';
            });

            const activeExecution = computed(() => {
                if (activeTab.value === '__all__') return {};
                return nodeExecutions[activeTab.value] || {};
            });

            const activeHeaderStatus = computed(() => {
                return activeTab.value === '__all__'
                    ? overallStatus.value
                    : (activeExecution.value.status || 'IDLE');
            });

            const activeDurationDisplay = computed(() => {
                const exec = activeExecution.value;
                if (exec.durationMs !== null && exec.durationMs !== undefined) {
                    return `${(exec.durationMs / 1000).toFixed(1)}s`;
                }
                if (anyExecutionActive.value && liveDurationStr.value) {
                    return liveDurationStr.value;
                }
                return '-';
            });

            const isDispatchDisabled = computed(() => {
                if (anyExecutionActive.value) return true;
                if (!targetCheck.value.executable) return true;
                return !(permissions.value.canExecute && !permissions.value.isDemo);
            });

            const dispatchDisabledTitle = computed(() => {
                if (!anyExecutionActive.value && !targetCheck.value.executable) {
                    return targetCheck.value.reason;
                }
                return '';
            });

            const displayedLogs = computed(() => {
                if (activeTab.value === '__all__') {
                    return allLogs.value.map((item, idx) => ({
                        key: `all-${idx}`,
                        lineNumber: idx + 1,
                        nodeTag: item.nodeId && item.nodeId !== 'unknown' ? item.nodeId : null,
                        lineClass: classifyLineType(item.text, item.type),
                        html: ansiToHtml(item.text)
                    }));
                }
                const exec = nodeExecutions[activeTab.value];
                const logs = exec ? exec.logs : [];
                return logs.map((item, idx) => ({
                    key: `${activeTab.value}-${idx}`,
                    lineNumber: idx + 1,
                    nodeTag: null,
                    lineClass: classifyLineType(item.text, item.type),
                    html: ansiToHtml(item.text)
                }));
            });

            const startDurationTicker = (initialStartMs = null) => {
                if (durationTicker) clearInterval(durationTicker);
                executionStartTime = initialStartMs || Date.now();
                liveDurationStr.value = `${((Date.now() - executionStartTime) / 1000).toFixed(1)}s`;
                durationTicker = setInterval(() => {
                    if (executionStartTime) {
                        liveDurationStr.value = `${((Date.now() - executionStartTime) / 1000).toFixed(1)}s`;
                    }
                }, 100);
            };

            const stopDurationTicker = () => {
                if (durationTicker) {
                    clearInterval(durationTicker);
                    durationTicker = null;
                }
            };

            watch(anyExecutionActive, (active) => {
                if (active) {
                    if (!durationTicker) {
                        let earliest = null;
                        for (const nid of summaryNodeIds.value) {
                            const exec = nodeExecutions[nid];
                            if (exec && (exec.status === 'RUNNING' || exec.status === 'PENDING') && exec.startedAt) {
                                const t = new Date(exec.startedAt).getTime();
                                if (!isNaN(t) && (earliest === null || t < earliest)) {
                                    earliest = t;
                                }
                            }
                        }
                        startDurationTicker(earliest);
                    }
                } else {
                    stopDurationTicker();
                }
            });

            watch([() => displayedLogs.value.length, activeTab], async () => {
                if (!autoScroll.value) return;
                await nextTick();
                if (terminalBodyRef.value) {
                    terminalBodyRef.value.scrollTop = terminalBodyRef.value.scrollHeight;
                }
            });

            const syncTargetSelection = () => {
                const type = targetType.value;
                if (type === 'services' || type === 'all') {
                    targetValue.value = '';
                    updateUrl(null);
                } else if (type === 'group') {
                    updateUrl(null);
                    const grpList = availableGroups.value;
                    if (selectedGroupId.value && grpList.includes(selectedGroupId.value)) {
                        targetValue.value = selectedGroupId.value;
                    } else if (grpList.length > 0) {
                        selectedGroupId.value = grpList[0];
                        targetValue.value = selectedGroupId.value;
                    } else {
                        targetValue.value = '';
                    }
                } else {
                    const targetId = selectedNodeId.value || initialNodeId.value || myNodeId.value || (nodes.value[0]?.id || '');
                    targetValue.value = targetId;
                    if (targetId) {
                        selectedNodeId.value = targetId;
                        updateUrl(targetId);
                    }
                }
            };

            const onTargetTypeChange = () => {
                syncTargetSelection();
            };

            const onTargetValueChange = () => {
                if (targetType.value === 'node') {
                    selectedNodeId.value = targetValue.value;
                    updateUrl(targetValue.value || null);
                } else if (targetType.value === 'group') {
                    selectedGroupId.value = targetValue.value;
                    updateUrl(null);
                }
            };

            const appendLogLine = (nodeId, line, type = '', seq = null) => {
                if (line === null || line === undefined) return;
                const exec = ensureNode(nodeId);
                exec.logs.push({ text: line, type, seq });
                allLogs.value.push({ nodeId, text: line, type, seq });
            };

            const appendTerminalLineToAll = (line, type = 'info') => {
                allLogs.value.push({ nodeId: 'cluster', text: line, type });
                Object.keys(nodeExecutions).forEach((nid) => {
                    nodeExecutions[nid].logs.push({ text: line, type });
                });
            };

            const syncTabSelection = () => {
                const ids = tabNodeIds.value;
                if (isMultiNodeTab.value) {
                    if (activeTab.value !== '__all__' && !ids.includes(activeTab.value)) {
                        activeTab.value = '__all__';
                    }
                } else if (ids.length === 1) {
                    activeTab.value = ids[0];
                }
            };

            const dispatchBuild = () => {
                if (!permissions.value.canExecute) {
                    alert('You do not have permission to execute build scripts.');
                    return;
                }
                if (permissions.value.isDemo) {
                    alert('Executing build scripts is not allowed in the demo environment.');
                    return;
                }
                if (!targetCheck.value.executable) {
                    alert(`Cannot execute build:\n${targetCheck.value.reason}`);
                    return;
                }
                if (!scriptName.value) {
                    alert('Please select a script to execute.');
                    return;
                }

                const type = targetType.value;
                const val = targetValue.value;
                const trimmedBranch = branch.value.trim();

                let tNodeId = null;
                let tGroup = null;
                let tAll = false;
                let tServices = false;
                let targetLabel = 'all nodes';
                let nextTargets = [];

                if (type === 'services') {
                    tServices = true;
                    targetLabel = 'ALL service nodes in cluster';
                    const serviceNodes = nodes.value.filter((n) => !n.console);
                    nextTargets = (serviceNodes.length > 0 ? serviceNodes : nodes.value).map((n) => n.id);
                } else if (type === 'all') {
                    tAll = true;
                    targetLabel = 'ALL nodes in cluster';
                    nextTargets = nodes.value.map((n) => n.id);
                } else if (type === 'group') {
                    tGroup = val;
                    targetLabel = `Group '${val}'`;
                    nextTargets = nodes.value.filter((n) => n.group === val).map((n) => n.id);
                } else {
                    tNodeId = val || selectedNodeId.value || initialNodeId.value || myNodeId.value;
                    targetLabel = `Node '${tNodeId}'`;
                    nextTargets = [tNodeId];
                }
                nextTargets.sort();
                activeTargetNodes.value = nextTargets;

                currentExecutionId.value = null;
                allLogs.value = [];
                Object.keys(nodeExecutions).forEach((k) => delete nodeExecutions[k]);

                nextTargets.forEach((nid) => {
                    const exec = ensureNode(nid);
                    exec.executionId = null;
                    exec.status = 'PENDING';
                    exec.scriptName = scriptName.value;
                    exec.gitBranch = trimmedBranch || '-';
                    exec.startedAt = new Date().toISOString();
                });

                activeTab.value = nextTargets.length > 1 ? '__all__' : nextTargets[0];
                syncTabSelection();
                startDurationTicker();
                lastHandledErrorKey = null;

                const initMsg = `[INIT] Requesting execution of ${scriptName.value} on ${targetLabel}...`;
                allLogs.value.push({ nodeId: 'cluster', text: initMsg, type: 'info' });
                nextTargets.forEach((nid) => {
                    if (nodeExecutions[nid]) {
                        nodeExecutions[nid].logs.push({ text: initMsg, type: 'info' });
                    }
                });

                if (wsClient) {
                    const req = {
                        header: 'execute',
                        targetNodeId: tNodeId,
                        targetGroup: tGroup,
                        targetAll: tAll,
                        targetServices: tServices,
                        scriptName: scriptName.value,
                        parameters: {}
                    };
                    if (trimmedBranch) {
                        req.parameters.branch = trimmedBranch;
                    }
                    wsClient.sendMessage(req);
                } else {
                    alert('WebSocket connection is not established.');
                }
            };

            const quickRun = (targetScript) => {
                if (!permissions.value.canExecute) {
                    alert('You do not have permission to execute build scripts.');
                    return;
                }
                if (permissions.value.isDemo) {
                    alert('Executing build scripts is not allowed in the demo environment.');
                    return;
                }
                if (!targetCheck.value.executable) {
                    alert(`Cannot execute build:\n${targetCheck.value.reason}`);
                    return;
                }

                let targetLabel = 'target node';
                if (targetType.value === 'services') targetLabel = 'ALL service nodes in cluster';
                else if (targetType.value === 'all') targetLabel = 'ALL nodes in cluster';
                else if (targetType.value === 'group') targetLabel = `Group '${targetValue.value}'`;
                else if (targetValue.value) targetLabel = `Node '${targetValue.value}'`;

                const info = SCRIPT_PIPELINE_MAP[targetScript];
                const title = info ? info.title : targetScript;
                if (!confirm(`Are you sure you want to execute [${title}] on ${targetLabel}?`)) {
                    return;
                }

                scriptName.value = targetScript;
                dispatchBuild();
            };

            const cancelBuild = () => {
                if (!permissions.value.canExecute) {
                    alert('You do not have permission to cancel build executions.');
                    return;
                }
                if (permissions.value.isDemo) {
                    alert('Canceling build executions is not allowed in the demo environment.');
                    return;
                }
                if (!confirm('Are you sure you want to cancel the currently running execution?')) {
                    return;
                }
                if (!wsClient) return;

                let sent = 0;
                const nodeIds = summaryNodeIds.value;
                nodeIds.forEach((nid) => {
                    const exec = nodeExecutions[nid];
                    const execId = (exec && exec.executionId) ? exec.executionId : currentExecutionId.value;
                    if (execId && (!exec || exec.status === 'RUNNING' || exec.status === 'PENDING')) {
                        wsClient.sendMessage({
                            header: 'cancel',
                            executionId: execId,
                            targetNodeId: nid
                        });
                        sent++;
                        if (exec) {
                            exec.status = 'CANCELLED';
                        }
                    }
                });

                if (sent === 0 && currentExecutionId.value) {
                    let fallbackNodeId = null;
                    if (targetType.value === 'node') {
                        fallbackNodeId = targetValue.value || selectedNodeId.value || initialNodeId.value || myNodeId.value;
                    } else if (activeTargetNodes.value.length === 1) {
                        fallbackNodeId = activeTargetNodes.value[0];
                    }
                    wsClient.sendMessage({
                        header: 'cancel',
                        executionId: currentExecutionId.value,
                        targetNodeId: fallbackNodeId
                    });
                    nodeIds.forEach((nid) => {
                        const exec = nodeExecutions[nid];
                        if (exec && (exec.status === 'RUNNING' || exec.status === 'PENDING')) {
                            exec.status = 'CANCELLED';
                        }
                    });
                }

                appendTerminalLineToAll('[ABORT] Cancellation signal sent for active executions...', 'warn');
                stopDurationTicker();
            };

            const clearTerminal = () => {
                if (activeTab.value === '__all__') {
                    allLogs.value = [];
                } else if (nodeExecutions[activeTab.value]) {
                    nodeExecutions[activeTab.value].logs = [];
                }
            };

            const onLineNumbersChange = () => {
                try {
                    localStorage.setItem('buildConsole_showLineNumbers', showLineNumbers.value ? 'true' : 'false');
                } catch {}
            };

            const onWordWrapChange = () => {
                try {
                    localStorage.setItem('buildConsole_wordWrap', wordWrap.value ? 'true' : 'false');
                } catch {}
            };

            const downloadLogs = () => {
                let textLogs = [];
                if (activeTab.value === '__all__') {
                    textLogs = allLogs.value.map((item) => `[${item.nodeId || 'cluster'}] ${stripAnsi(item.text)}`);
                } else if (nodeExecutions[activeTab.value]) {
                    textLogs = nodeExecutions[activeTab.value].logs.map((item) => stripAnsi(item.text));
                }

                if (textLogs.length === 0) {
                    alert('No logs to download for the current tab.');
                    return;
                }

                const blob = new Blob([textLogs.join('\n')], { type: 'text/plain;charset=utf-8' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `build-${activeTab.value}-${currentExecutionId.value || 'log'}.log`;
                a.style.display = 'none';
                document.body.appendChild(a);
                a.click();
                setTimeout(() => {
                    document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                }, 1000);
            };

            const fetchDaemonLog = async (type = 'stderr') => {
                const defaultName = `daemon-${type}.log`;
                const target = activeTab.value !== '__all__' ? activeTab.value : (initialNodeId.value || myNodeId.value || 'gateway');
                appendTerminalLineToAll(`[DAEMON LOG] Fetching latest ${defaultName} from '${target}'...`, 'info');
                try {
                    const response = await fetch(`${basePath}/cluster/build/daemon-log?type=${type}&nodeId=${encodeURIComponent(target)}&lines=200`);
                    const res = await response.json();
                    if (res.success && res.data) {
                        const filename = res.data.fileName || defaultName;
                        const timeStr = formatLogTimestamp(res.data.lastModified || res.data.creationTime);
                        const sizeStr = (res.data.size !== undefined && res.data.size !== null) ? ` | Size: ${res.data.size} B` : '';
                        const metaStr = timeStr ? ` | Date: ${timeStr}` : '';

                        if (res.data.content && res.data.content.trim().length > 0) {
                            const lineType = type === 'stderr' ? 'warn' : 'info';
                            appendTerminalLineToAll(`--- [ ${filename}${metaStr}${sizeStr} ] ---`, lineType);
                            res.data.content.trim().split('\n').forEach((l) => {
                                appendTerminalLineToAll(l, type === 'stderr' ? 'warn' : '');
                            });
                            appendTerminalLineToAll(`--- [ End of ${filename} ] ---`, lineType);
                        } else {
                            appendTerminalLineToAll(`[DAEMON LOG] ${filename}${metaStr} is currently empty.`, 'info');
                        }
                    } else {
                        appendTerminalLineToAll(`[DAEMON LOG] Failed to fetch ${defaultName}: ${res.error || 'Unknown error'}`, 'error');
                    }
                } catch (err) {
                    appendTerminalLineToAll(`[DAEMON LOG] Network error while fetching ${defaultName}: ${err.message}`, 'error');
                }
            };

            const loadExecutionLogs = async (execId) => {
                if (!execId) return;
                try {
                    const response = await fetch(`${basePath}/cluster/build/logs?executionId=${encodeURIComponent(execId)}`);
                    const res = await response.json();
                    if (res && res.success && res.data) {
                        const nodeLogs = res.data.nodeLogs;
                        if (nodeLogs && typeof nodeLogs === 'object') {
                            allLogs.value = [];
                            Object.keys(nodeLogs).forEach((nid) => {
                                const lines = nodeLogs[nid];
                                if (Array.isArray(lines)) {
                                    const exec = ensureNode(nid);
                                    exec.logs = [];
                                    lines.forEach((l) => {
                                        if (l !== null && l !== undefined) {
                                            exec.logs.push({ text: l, type: '' });
                                            allLogs.value.push({ nodeId: nid, text: l, type: '' });
                                        }
                                    });
                                }
                            });
                        } else if (Array.isArray(res.data.logs)) {
                            const nid = res.data.nodeId || initialNodeId.value || myNodeId.value;
                            const exec = ensureNode(nid);
                            exec.logs = [];
                            allLogs.value = [];
                            res.data.logs.forEach((l) => {
                                if (l !== null && l !== undefined) {
                                    exec.logs.push({ text: l, type: '' });
                                    allLogs.value.push({ nodeId: nid, text: l, type: '' });
                                }
                            });
                        }
                    }
                } catch (err) {
                    console.warn(`Failed to load execution logs for ${execId}`, err);
                }
            };

            const openNodesPopup = () => {
                openConsolePopup(`${basePath}/cluster/nodes/popup/`, 'clusterNodesPopup');
            };

            const openAuditPopup = () => {
                openConsolePopup(`${basePath}/cluster/build/audit/`, 'buildAuditTrailPopup');
            };

            const startWebSocket = (token) => {
                const buildNode = {
                    id: initialNodeId.value || myNodeId.value || 'gateway',
                    endpoint: {
                        path: `${basePath}/build-deploy`,
                        token
                    }
                };
                const subscribeParams = targetExecutionId.value ? { executionId: targetExecutionId.value } : null;

                wsClient = connectClient(buildNode, {
                    token,
                    subscribeParams,
                    onEstablished: () => {
                        connectionStatus.value = { text: 'CONNECTED', badgeClass: 'bg-success' };
                    },
                    onRetry: (count, max) => {
                        connectionStatus.value = { text: `RECONNECTING (${count}/${max})...`, badgeClass: 'bg-warning' };
                    },
                    onClose: () => {
                        connectionStatus.value = { text: 'DISCONNECTED', badgeClass: 'bg-danger' };
                    },
                    onMessage: (message) => {
                        const header = message.header;
                        const nodeId = message.nodeId || message.targetNodeId || 'unknown';
                        const validNodeIds = nodes.value.map((n) => n.id);

                        if (nodeId !== 'unknown' && nodeId !== 'cluster' && !validNodeIds.includes(nodeId) && !activeTargetNodes.value.includes(nodeId)) {
                            return;
                        }

                        if (header === 'log') {
                            if (currentExecutionId.value && message.executionId && message.executionId !== currentExecutionId.value) {
                                return;
                            }
                            if (!currentExecutionId.value && message.executionId) {
                                currentExecutionId.value = message.executionId;
                            }
                            const exec = ensureNode(nodeId);
                            if (exec.status === 'PENDING' || exec.status === 'IDLE') {
                                exec.status = 'RUNNING';
                            }
                            if (message.line) {
                                appendLogLine(nodeId, message.line, '', message.seq);
                            }
                        } else if (header === 'logBackfill') {
                            if (currentExecutionId.value && message.executionId && message.executionId !== currentExecutionId.value) {
                                return;
                            }
                            if (!currentExecutionId.value && message.executionId) {
                                currentExecutionId.value = message.executionId;
                            }
                            if (Array.isArray(message.lines)) {
                                const exec = ensureNode(nodeId);
                                exec.logs = [];
                                allLogs.value = allLogs.value.filter((item) => item.nodeId !== nodeId);
                                message.lines.forEach((l) => {
                                    if (l !== null && l !== undefined) {
                                        exec.logs.push({ text: l, type: '' });
                                        allLogs.value.push({ nodeId, text: l, type: '' });
                                    }
                                });
                            }
                        } else if (header === 'status') {
                            if (!currentExecutionId.value && message.executionId) {
                                currentExecutionId.value = message.executionId;
                            } else if (currentExecutionId.value && message.executionId && message.executionId !== currentExecutionId.value) {
                                const anyActive = Object.values(nodeExecutions).some((e) => e.status === 'RUNNING' || e.status === 'PENDING');
                                if (!anyActive && (message.status === 'RUNNING' || message.status === 'PENDING')) {
                                    currentExecutionId.value = message.executionId;
                                } else {
                                    return;
                                }
                            }
                            if (message.error) {
                                const errorKey = `${message.executionId || ''}:${message.error}`;
                                if (lastHandledErrorKey !== errorKey) {
                                    lastHandledErrorKey = errorKey;
                                    appendLogLine(nodeId, `[ERROR] ${message.error}`, 'error');
                                }
                            }
                            const exec = ensureNode(nodeId);
                            Object.assign(exec, message);
                            if (message.executionId) {
                                currentExecutionId.value = message.executionId;
                            }
                        }
                    }
                }, '');
            };

            onMounted(async () => {
                try {
                    const savedShowLineNumbers = localStorage.getItem('buildConsole_showLineNumbers');
                    if (savedShowLineNumbers !== null) showLineNumbers.value = savedShowLineNumbers === 'true';
                    const savedWordWrap = localStorage.getItem('buildConsole_wordWrap');
                    if (savedWordWrap !== null) wordWrap.value = savedWordWrap === 'true';
                } catch {}

                let initial = readSsrInitialState();
                if (!initial) {
                    const params = new URLSearchParams();
                    if (initialNodeId.value) params.set('nodeId', initialNodeId.value);
                    if (targetExecutionId.value) params.set('executionId', targetExecutionId.value);
                    const queryStr = params.toString();
                    const response = await fetch(`${basePath}/cluster/build/init${queryStr ? '?' + queryStr : ''}`);
                    const res = await response.json();
                    initial = res.success ? res.data : res;
                }

                clusterMode.value = initial.clusterMode || 'direct';
                nodes.value = initial.nodes || [];
                myNodeId.value = initial.myNodeId || '';
                if (initial.targetNodeId) initialNodeId.value = initial.targetNodeId;
                if (initial.targetExecutionId) targetExecutionId.value = initial.targetExecutionId;
                if (initial.permissions) permissions.value = initial.permissions;

                selectedNodeId.value = initialNodeId.value || myNodeId.value || (nodes.value[0]?.id || '');
                targetType.value = initialNodeId.value ? 'node' : 'services';
                syncTargetSelection();

                const recentExecutedNodes = [];
                if (initial.lastExecutions && typeof initial.lastExecutions === 'object') {
                    Object.keys(initial.lastExecutions).forEach((nid) => {
                        const execData = initial.lastExecutions[nid];
                        if (execData) {
                            const exec = ensureNode(nid);
                            Object.assign(exec, execData);
                            if (execData.executionId) currentExecutionId.value = execData.executionId;
                            recentExecutedNodes.push(nid);
                        }
                    });
                } else if (initial.lastExecution) {
                    const execData = initial.lastExecution;
                    const nid = execData.nodeId || execData.targetNodeId || initialNodeId.value || myNodeId.value;
                    if (nid) {
                        const exec = ensureNode(nid);
                        Object.assign(exec, execData);
                        if (execData.executionId) currentExecutionId.value = execData.executionId;
                        recentExecutedNodes.push(nid);
                    }
                }

                if (recentExecutedNodes.length > 0) {
                    activeTargetNodes.value = recentExecutedNodes;
                } else if (targetType.value === 'services') {
                    const serviceNodes = nodes.value.filter((n) => !n.console);
                    activeTargetNodes.value = (serviceNodes.length > 0 ? serviceNodes : nodes.value).map((n) => n.id);
                } else if (targetType.value === 'node') {
                    const nodeVal = targetValue.value || selectedNodeId.value || initialNodeId.value || myNodeId.value;
                    activeTargetNodes.value = nodeVal ? [nodeVal] : [];
                }
                activeTargetNodes.value.sort();

                if (initialNodeId.value && activeTargetNodes.value.includes(initialNodeId.value)) {
                    activeTab.value = initialNodeId.value;
                } else {
                    activeTab.value = activeTargetNodes.value.length > 1 ? '__all__' : (activeTargetNodes.value[0] || '__all__');
                }
                syncTabSelection();

                loading.value = false;

                if (targetExecutionId.value) {
                    currentExecutionId.value = targetExecutionId.value;
                    loadExecutionLogs(targetExecutionId.value);
                    const refExec = initial.lastExecution || (initial.lastExecutions && Object.values(initial.lastExecutions)[0]);
                    if (refExec) {
                        if (refExec.scriptName) scriptName.value = refExec.scriptName;
                        if (refExec.gitBranch && refExec.gitBranch !== '-') branch.value = refExec.gitBranch;
                    }
                }

                if (permissions.value.canViewBuild) {
                    const token = await fetchToken();
                    startWebSocket(token);
                }
            });

            onUnmounted(() => {
                stopDurationTicker();
            });

            return {
                loading,
                clusterMode,
                permissions,
                targetType,
                targetValue,
                availableGroups,
                nodeOptions,
                targetCheck,
                scriptName,
                branch,
                currentPipeline,
                connectionStatus,
                activeTab,
                tabNodeIds,
                isMultiNodeTab,
                summaryNodeIds,
                nodeExecutions,
                anyExecutionActive,
                overallStatus,
                activeExecution,
                activeHeaderStatus,
                activeDurationDisplay,
                isDispatchDisabled,
                dispatchDisabledTitle,
                terminalBodyRef,
                autoScroll,
                showLineNumbers,
                wordWrap,
                displayedLogs,
                getBadgeClass,
                formatDateTimeSafe,
                onTargetTypeChange,
                onTargetValueChange,
                quickRun,
                dispatchBuild,
                cancelBuild,
                clearTerminal,
                onLineNumbersChange,
                onWordWrapChange,
                downloadLogs,
                fetchDaemonLog,
                openNodesPopup,
                openAuditPopup
            };
        },
        template: `
            <div v-if="loading" class="text-center py-5 text-muted">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div>
                Loading Build &amp; Deployment...
            </div>
            <div v-else-if="!permissions.canViewBuild" class="alert alert-danger my-4">
                <h4 class="alert-heading"><i class="bi bi-exclamation-triangle-fill"></i> Access Denied</h4>
                <p class="mb-0">You do not have permission to access this page.</p>
            </div>
            <template v-else>
                <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-3 mb-3">
                    <div>
                        <div class="d-flex align-items-center gap-2 mb-1">
                            <h3 class="fw-bold mb-0">Build &amp; Deployment</h3>
                        </div>
                        <p class="text-muted mb-0 small">Remote build script execution and automated continuous delivery</p>
                    </div>
                    <div class="d-flex flex-column align-items-end justify-content-end gap-2">
                        <div class="d-flex flex-nowrap align-items-center gap-2">
                            <span class="text-muted text-nowrap small">Cluster Mode:</span>
                            <span class="fw-bold text-primary">{{ clusterMode.toUpperCase() }}</span>
                        </div>
                        <div class="d-flex flex-wrap flex-sm-nowrap justify-content-end align-items-center gap-2">
                            <button type="button" class="btn btn-sm btn-outline-secondary text-nowrap" @click="openNodesPopup">
                                <i class="bi bi-hdd-network me-1"></i> Manage Nodes
                            </button>
                            <button type="button" class="btn btn-sm btn-outline-secondary text-nowrap" @click="openAuditPopup">
                                <i class="bi bi-clock-history me-1"></i> Audit Trail
                            </button>
                        </div>
                    </div>
                </div>

                <div class="card target-selector">
                    <div class="row align-items-center gy-1">
                        <div class="col-auto">
                            <label class="fw-bold small text-muted text-uppercase">Target Node</label>
                        </div>
                        <div class="col-md-3">
                            <select id="target-type" v-model="targetType" @change="onTargetTypeChange" class="form-select form-select-sm">
                                <option value="services">All Service Nodes</option>
                                <option value="all">All Nodes in Cluster</option>
                                <option value="group">Specific Group</option>
                                <option value="node">Individual Node</option>
                            </select>
                        </div>
                        <div v-show="targetType === 'group' || targetType === 'node'" class="col-md-5" id="target-value-container">
                            <div class="d-flex align-items-center gap-2">
                                <select id="target-value" v-model="targetValue" @change="onTargetValueChange" class="form-select form-select-sm">
                                    <template v-if="targetType === 'group'">
                                        <option v-for="g in availableGroups" :key="g" :value="g">{{ g }}</option>
                                    </template>
                                    <template v-else-if="targetType === 'node'">
                                        <option v-for="opt in nodeOptions"
                                                :key="opt.value"
                                                :value="opt.value"
                                                :class="{ 'text-danger': opt.isDead, 'fst-italic': opt.isHistory }">
                                            {{ opt.label }}
                                        </option>
                                    </template>
                                </select>
                                <span v-if="!targetCheck.executable"
                                      id="target-warning-badge"
                                      class="badge bg-danger-subtle text-danger text-nowrap"
                                      :title="targetCheck.reason">
                                    <i class="bi bi-exclamation-triangle-fill me-1"></i>Offline
                                </span>
                            </div>
                        </div>
                        <div class="col text-end">
                            <span id="connection-indicator" class="badge status-pill" :class="connectionStatus.badgeClass">{{ connectionStatus.text }}</span>
                        </div>
                    </div>

                    <!-- Quick Action Bar -->
                    <div v-if="permissions.canShowExecuteControls" class="quick-actions border-top pt-2 mt-3">
                        <span class="quick-label small text-muted me-2"><i class="bi bi-lightning-charge-fill text-warning"></i> Quick:</span>
                        <button type="button" class="btn btn-sm btn-primary" :disabled="isDispatchDisabled" :title="dispatchDisabledTitle" @click="quickRun('5-pull_build_deploy.sh')">
                            <i class="bi bi-play-fill"></i> Full Build &amp; Deploy
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-primary" :disabled="isDispatchDisabled" :title="dispatchDisabledTitle" @click="quickRun('1-pull.sh')">
                            <i class="bi bi-cloud-arrow-down"></i> 1. Pull
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-primary" :disabled="isDispatchDisabled" :title="dispatchDisabledTitle" @click="quickRun('2-build.sh')">
                            <i class="bi bi-gear"></i> 2. Maven Build
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-primary" :disabled="isDispatchDisabled" :title="dispatchDisabledTitle" @click="quickRun('3-deploy_config.sh')">
                            <i class="bi bi-sliders"></i> 3. Config Deploy
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-primary" :disabled="isDispatchDisabled" :title="dispatchDisabledTitle" @click="quickRun('4-deploy_webapps.sh')">
                            <i class="bi bi-window"></i> 4. Webapps Deploy
                        </button>
                    </div>
                </div>

                <div class="build-container">
                    <!-- Left: Control & Metadata Panel -->
                    <div class="control-panel">
                        <div class="card info-card">
                            <h6 class="fw-bold mb-3"><i class="bi bi-terminal me-1"></i> Script Execution</h6>

                            <div class="mb-3">
                                <label class="form-label small fw-bold text-muted">Execution Action / Script</label>
                                <select id="script-selector" v-model="scriptName" class="form-select form-select-sm">
                                    <optgroup label="🚀 Standard Deploy (Recommended)">
                                        <option value="5-pull_build_deploy.sh">Full Build &amp; Deploy (Git Pull + Build + Deploy All)</option>
                                        <option value="6-pull_deploy.sh">Fast Deploy (Git Pull + Deploy, No Rebuild)</option>
                                    </optgroup>
                                    <optgroup label="⚙️ Single Step (Pipeline Execution)">
                                        <option value="1-pull.sh">1. Git Pull Only (Fetch Source)</option>
                                        <option value="2-build.sh">2. Maven Build Only (Compile &amp; Package)</option>
                                        <option value="3-deploy_config.sh">3. Deploy Config Only</option>
                                        <option value="4-deploy_webapps.sh">4. Deploy Webapps Only</option>
                                    </optgroup>
                                    <optgroup label="🛠️ Selective Deploy (Advanced)">
                                        <option value="7-pull_deploy_config_only.sh">Pull &amp; Deploy Config Only</option>
                                        <option value="8-pull_deploy_webapps_only.sh">Pull &amp; Deploy Webapps Only</option>
                                        <option value="9-pull_deploy_config_webapps_only.sh">Pull &amp; Deploy Config &amp; Webapps</option>
                                    </optgroup>
                                </select>
                            </div>

                            <!-- Pipeline Flow Preview Card -->
                            <div v-if="currentPipeline" id="pipeline-preview" class="card p-2 mb-3">
                                <div class="d-flex align-items-center justify-content-between mb-1">
                                    <span class="fw-bold small text-primary"><i class="bi bi-diagram-3-fill me-1"></i>Pipeline Flow</span>
                                    <code class="small text-muted">{{ scriptName }}</code>
                                </div>
                                <div class="d-flex flex-wrap align-items-center my-2 lh-lg">
                                    <template v-for="(step, idx) in currentPipeline.steps" :key="step.name">
                                        <i v-if="idx > 0" class="bi bi-arrow-right text-muted small mx-1"></i>
                                        <span class="badge bg-secondary-subtle text-body border px-2 py-1">
                                            <i class="bi me-1 text-primary" :class="step.icon"></i>{{ step.name }}
                                        </span>
                                    </template>
                                </div>
                                <div class="text-muted" style="font-size: 0.76rem;">{{ currentPipeline.desc }}</div>
                            </div>

                            <div>
                                <label class="form-label small fw-bold text-muted">Git Branch / Tag (Optional)</label>
                                <input type="text" v-model="branch" id="param-branch" class="form-control form-control-sm" placeholder="e.g. main, release/v1.0">
                            </div>

                            <div class="d-grid gap-2 mt-3">
                                <button id="btn-dispatch"
                                        type="button"
                                        class="btn btn-primary"
                                        :disabled="isDispatchDisabled"
                                        :title="dispatchDisabledTitle"
                                        @click="dispatchBuild">
                                    <i class="bi bi-play-circle-fill me-1"></i> Execute Script
                                </button>
                                <button id="btn-cancel"
                                        type="button"
                                        class="btn btn-outline-danger"
                                        :disabled="!anyExecutionActive"
                                        @click="cancelBuild">
                                    <i class="bi bi-stop-circle-fill me-1"></i> Abort / Cancel
                                </button>
                            </div>
                        </div>

                        <!-- Execution Status Summary Card -->
                        <div class="card info-card metadata flex-grow-1">
                            <div class="d-flex justify-content-between align-items-center mb-3">
                                <h6 class="fw-bold mb-0">
                                    <i class="bi bi-info-circle me-1"></i>
                                    <span id="meta-view-title">{{ activeTab === '__all__' ? 'Cluster Execution Summary' : 'Current Execution' }}</span>
                                </h6>
                                <span id="exec-status-badge" class="badge status-pill" :class="getBadgeClass(activeHeaderStatus)">{{ activeHeaderStatus }}</span>
                            </div>

                            <!-- All Nodes Summary List View -->
                            <div v-if="activeTab === '__all__'" id="meta-all-view">
                                <div class="small text-muted mb-2">Click any node below or use tabs above to view specific output:</div>
                                <div id="meta-nodes-list" class="d-flex flex-column gap-2">
                                    <div v-for="nid in summaryNodeIds"
                                         :key="nid"
                                         class="card node-summary-card d-flex flex-row justify-content-between align-items-center p-2"
                                         @click="activeTab = nid">
                                        <div>
                                            <span class="fw-bold small"><i class="bi bi-hdd-network me-1"></i>{{ nid }}</span>
                                            <small class="text-muted ms-2">
                                                {{ (nodeExecutions[nid]?.durationMs != null) ? ((nodeExecutions[nid].durationMs / 1000).toFixed(1) + 's') : '-' }}
                                            </small>
                                        </div>
                                        <span class="badge status-pill small" :class="getBadgeClass(nodeExecutions[nid]?.status || 'IDLE')">
                                            {{ nodeExecutions[nid]?.status || 'IDLE' }}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            <!-- Single Node Detailed View -->
                            <div v-else id="meta-single-view">
                                <div class="meta-row">
                                    <span class="meta-label">Execution ID:</span>
                                    <span id="meta-exec-id" class="meta-value text-truncate" style="max-width: 180px;">{{ activeExecution.executionId || '-' }}</span>
                                </div>
                                <div class="meta-row">
                                    <span class="meta-label">Target Node:</span>
                                    <span id="meta-node-id" class="meta-value">{{ activeTab }}</span>
                                </div>
                                <div class="meta-row">
                                    <span class="meta-label">Git Branch:</span>
                                    <span id="meta-branch" class="meta-value">{{ activeExecution.gitBranch || '-' }}</span>
                                </div>
                                <div class="meta-row">
                                    <span class="meta-label">Before Commit:</span>
                                    <span id="meta-commit-before" class="meta-value">{{ activeExecution.gitCommitBefore ? String(activeExecution.gitCommitBefore).substring(0, 8) : '-' }}</span>
                                </div>
                                <div class="meta-row">
                                    <span class="meta-label">After Commit:</span>
                                    <span id="meta-commit-after" class="meta-value">{{ activeExecution.gitCommitAfter ? String(activeExecution.gitCommitAfter).substring(0, 8) : '-' }}</span>
                                </div>
                                <div class="meta-row">
                                    <span class="meta-label">Started At:</span>
                                    <span id="meta-started-at" class="meta-value">{{ formatDateTimeSafe(activeExecution.startedAt) }}</span>
                                </div>
                                <div class="meta-row">
                                    <span class="meta-label">Duration:</span>
                                    <span id="meta-duration" class="meta-value">{{ activeDurationDisplay }}</span>
                                </div>
                                <div class="meta-row">
                                    <span class="meta-label">Exit Code:</span>
                                    <span id="meta-exit-code" class="meta-value">{{ activeExecution.exitCode ?? '-' }}</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Right: Real-time Terminal Panel -->
                    <div class="card terminal-panel">
                        <!-- Top: Dynamic Node Tabs Bar -->
                        <div class="node-tabs-bar" id="node-tabs-bar">
                            <div v-if="isMultiNodeTab"
                                 class="node-tab"
                                 :class="{ active: activeTab === '__all__' }"
                                 @click="activeTab = '__all__'">
                                <i class="bi bi-globe2 me-1"></i>All Nodes
                            </div>
                            <div v-for="nid in tabNodeIds"
                                 :key="nid"
                                 :id="'tab-' + nid"
                                 class="node-tab"
                                 :class="{ active: activeTab === nid }"
                                 @click="activeTab = nid">
                                <i class="bi bi-hdd-network me-1"></i>{{ nid }}
                                <span :id="'tab-badge-' + nid" class="badge status-pill small" :class="getBadgeClass(nodeExecutions[nid]?.status || 'IDLE')">
                                    {{ nodeExecutions[nid]?.status || 'IDLE' }}
                                </span>
                            </div>
                        </div>

                        <div class="terminal-header">
                            <div class="d-flex align-items-center gap-2 flex-shrink-0">
                                <span id="active-tab-title" class="text-white small fw-bold terminal-title">
                                    <template v-if="activeTab === '__all__'">
                                        <i class="bi bi-globe2 me-1 text-primary"></i> All Nodes Live Output
                                    </template>
                                    <template v-else>
                                        <i class="bi bi-hdd-network-fill me-1 text-primary"></i> Node <code>{{ activeTab }}</code> Live Output
                                    </template>
                                </span>
                                <span v-if="anyExecutionActive" id="terminal-spinner" class="spinner-border spinner-border-sm text-primary" role="status"></span>
                            </div>
                            <div class="d-flex align-items-center gap-1 gap-sm-2 flex-wrap ms-auto">
                                <div class="dropdown">
                                    <button class="btn btn-xs btn-outline-secondary text-white-50 dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false" title="View Daemon Logs">
                                        <i class="bi bi-file-earmark-text me-sm-1"></i><span class="d-none d-sm-inline">Daemon Logs</span>
                                    </button>
                                    <ul class="dropdown-menu dropdown-menu-end dropdown-menu-dark shadow-sm">
                                        <li><a class="dropdown-item small" href="javascript:void(0)" @click.prevent="fetchDaemonLog('stderr')"><i class="bi bi-exclamation-triangle text-danger me-2"></i>daemon-stderr.log</a></li>
                                        <li><a class="dropdown-item small" href="javascript:void(0)" @click.prevent="fetchDaemonLog('stdout')"><i class="bi bi-file-text text-info me-2"></i>daemon-stdout.log</a></li>
                                    </ul>
                                </div>
                                <div class="form-check form-switch form-check-inline m-0 text-white small d-flex align-items-center gap-1 ps-4 pe-1">
                                    <input class="form-check-input ms-0 me-1" type="checkbox" id="auto-scroll" v-model="autoScroll" title="Toggle Auto-scroll">
                                    <label class="form-check-label d-none d-md-inline" for="auto-scroll">Auto-scroll</label>
                                </div>
                                <div class="form-check form-switch form-check-inline m-0 text-white small d-flex align-items-center gap-1 ps-2 pe-1">
                                    <input class="form-check-input ms-0 me-1" type="checkbox" id="show-line-numbers" v-model="showLineNumbers" @change="onLineNumbersChange" title="Toggle Line Numbers">
                                    <label class="form-check-label d-none d-md-inline" for="show-line-numbers">Line Nos</label>
                                </div>
                                <div class="form-check form-switch form-check-inline m-0 text-white small d-flex align-items-center gap-1 ps-2 pe-1">
                                    <input class="form-check-input ms-0 me-1" type="checkbox" id="toggle-word-wrap" v-model="wordWrap" @change="onWordWrapChange" title="Toggle Word Wrap">
                                    <label class="form-check-label d-none d-md-inline" for="toggle-word-wrap">Wrap</label>
                                </div>
                                <button type="button" class="btn btn-xs btn-outline-secondary text-white-50" @click="clearTerminal" title="Clear Current Tab Terminal">
                                    <i class="bi bi-trash"></i>
                                </button>
                                <button type="button" class="btn btn-xs btn-outline-secondary text-white-50" @click="downloadLogs" title="Download Current Tab Logs">
                                    <i class="bi bi-download"></i>
                                </button>
                            </div>
                        </div>
                        <div ref="terminalBodyRef"
                             id="terminal-body"
                             class="terminal-body"
                             :class="{ 'hide-line-numbers': !showLineNumbers, 'no-wrap': !wordWrap }">
                            <div v-if="displayedLogs.length === 0" class="text-muted fst-italic">
                                Select a script and click 'Execute Script' to start real-time build &amp; deploy output stream...
                            </div>
                            <div v-else v-for="line in displayedLogs" :key="line.key" class="terminal-line" :class="line.lineClass">
                                <span class="line-number">{{ line.lineNumber }}</span>
                                <span class="line-content">
                                    <span v-if="line.nodeTag" class="node-tag">{{ line.nodeTag }}</span><span v-html="line.html"></span>
                                </span>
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
