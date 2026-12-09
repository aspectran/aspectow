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

import { createApp, ref, reactive, computed, onMounted } from 'vue';
import { useConsoleClient } from '@console/composables/useConsoleClient.js';
import { useClipboard } from '@console/composables/useClipboard.js';

export const meta = {
    title: 'Remote Commands',
    group: 'cluster-menu',
    groupLabel: 'Cluster',
    style: 'commands-page'
};

const COMMAND_TEMPLATES = {
    sysinfo: 'command: sysinfo\narguments: {\n    item: { value: mem }\n}',
    translet: 'command: translet\ntranslet: demo/commands/hello',
    restart: 'command: restart\nrequeuable: false'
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

function getHistoryStatusClass(status) {
    if (status === 'completed') return 'bg-success';
    if (status === 'failed') return 'bg-danger';
    if (status === 'partial') return 'bg-info';
    return 'bg-warning';
}

function formatNodeOptionLabel(n) {
    let title = (n.title && n.title !== n.id) ? `${n.title} (${n.id})` : n.id;
    if (n.console) title += ' [Console]';
    if (n.status && n.status.toUpperCase() === 'DEAD') title += ' [DEAD]';
    else if (n.hasCommandManager === false) title += ' [NO COMMAND MANAGER]';
    return title;
}

export function mount(container, routeContext) {
    const basePath = routeContext.basePath || '';
    const isPopup = document.body.classList.contains('popup') || routeContext.query?.layout === 'popup';

    const app = createApp({
        setup() {
            const { fetchToken, connectClient, stopAll } = useConsoleClient(basePath);
            const { copied, copy } = useClipboard();

            const loading = ref(true);
            const clusterMode = ref('');
            const myNodeId = ref('');
            const initialTargetNodeId = ref(routeContext.query?.nodeId || '');
            const nodes = ref([]);
            const permissions = ref({
                canExecuteCommands: true,
                isSuperAdmin: false,
                isDemo: false
            });

            const targetType = ref('services');
            const targetValue = ref('');
            const commandText = ref(COMMAND_TEMPLATES.sysinfo);
            const commandHistory = ref([]);
            const selectedCommandId = ref(null);
            const placeholderMessage = ref('Select a command from history or dispatch a new one to see results.');
            const errorState = ref(null);

            const gatewayState = ref({
                status: 'connecting', // connecting | connected | reconnecting | session_expired | disconnected
                retryCount: 0,
                maxRetries: 0
            });
            const directClients = {};
            const directClientStates = reactive({});

            const isGatewayMode = computed(() => clusterMode.value === 'gateway');
            const isDirectMode = computed(() => clusterMode.value !== 'gateway');

            const groupOptions = computed(() => {
                const groups = [...new Set(nodes.value.map((n) => n.group).filter(Boolean))];
                return groups.map((g) => {
                    const groupNodes = nodes.value.filter((n) => n.group === g);
                    const count = groupNodes.length;
                    const countText = count === 1 ? '1 Node' : `${count} Nodes`;
                    const hasCmdMgr = groupNodes.some((n) => n.hasCommandManager !== false && n.status?.toUpperCase() !== 'DEAD');
                    return {
                        value: g,
                        label: hasCmdMgr ? `${g} (${countText})` : `${g} (${countText}) [NO COMMAND MANAGER]`,
                        unsupported: !hasCmdMgr
                    };
                });
            });

            const groupedNodeOptions = computed(() => {
                const groups = [...new Set(nodes.value.map((n) => n.group).filter(Boolean))];
                const optGroups = groups.map((g) => {
                    const groupNodes = nodes.value.filter((n) => n.group === g);
                    const countText = groupNodes.length === 1 ? '1 Node' : `${groupNodes.length} Nodes`;
                    return {
                        label: `${g} (${countText})`,
                        options: groupNodes.map((n) => ({
                            value: n.id,
                            label: formatNodeOptionLabel(n),
                            isDead: n.status && n.status.toUpperCase() === 'DEAD',
                            isUnsupported: n.hasCommandManager === false
                        }))
                    };
                });

                const noGroup = nodes.value.filter((n) => !n.group);
                return { optGroups, noGroup: noGroup.map((n) => ({
                    value: n.id,
                    label: formatNodeOptionLabel(n),
                    isDead: n.status && n.status.toUpperCase() === 'DEAD',
                    isUnsupported: n.hasCommandManager === false
                })) };
            });

            const flatNodeOptions = computed(() => {
                return nodes.value.map((n) => ({
                    value: n.id,
                    label: formatNodeOptionLabel(n),
                    isDead: n.status && n.status.toUpperCase() === 'DEAD',
                    isUnsupported: n.hasCommandManager === false
                }));
            });

            const selectedCommand = computed(() => {
                if (!selectedCommandId.value) return null;
                return commandHistory.value.find((c) => c.id === selectedCommandId.value) || null;
            });

            const connectionIndicator = computed(() => {
                if (errorState.value) {
                    if (errorState.value.type === 'unreachable-node') {
                        return { text: 'NODE DEAD', badgeClass: 'bg-danger' };
                    }
                    return { text: 'UNSUPPORTED', badgeClass: 'bg-secondary' };
                }

                if (isGatewayMode.value) {
                    const st = gatewayState.value;
                    if (st.status === 'connected') return { text: 'CONNECTED', badgeClass: 'bg-success' };
                    if (st.status === 'reconnecting') return { text: `RECONNECTING (${st.retryCount}/${st.maxRetries})...`, badgeClass: 'bg-warning' };
                    if (st.status === 'session_expired') return { text: 'SESSION EXPIRED', badgeClass: 'bg-danger' };
                    if (st.status === 'disconnected') return { text: 'DISCONNECTED', badgeClass: 'bg-danger' };
                    return { text: 'CONNECTING...', badgeClass: 'bg-secondary' };
                }

                // Direct mode
                let targetNodes = [];
                if (targetType.value === 'node') {
                    if (targetValue.value) targetNodes.push(targetValue.value);
                } else if (targetType.value === 'group') {
                    targetNodes = nodes.value.filter((n) => n.group === targetValue.value).map((n) => n.id);
                } else if (targetType.value === 'services') {
                    targetNodes = nodes.value.filter((n) => !n.console).map((n) => n.id);
                } else {
                    targetNodes = nodes.value.map((n) => n.id);
                }

                if (targetNodes.length === 0) {
                    return { text: 'NO TARGET', badgeClass: 'bg-secondary' };
                }

                let connectedCount = 0;
                let connectingCount = 0;
                targetNodes.forEach((id) => {
                    const st = directClientStates[id];
                    if (st) {
                        if (st.established) connectedCount++;
                        else if (st.retrying) connectingCount++;
                    }
                });

                if (connectedCount === targetNodes.length) {
                    return { text: 'CONNECTED', badgeClass: 'bg-success' };
                }
                if (connectedCount > 0) {
                    return { text: `PARTIALLY CONNECTED (${connectedCount}/${targetNodes.length})`, badgeClass: 'bg-warning' };
                }
                if (connectingCount > 0) {
                    return { text: 'CONNECTING...', badgeClass: 'bg-warning' };
                }
                return { text: 'DISCONNECTED', badgeClass: 'bg-danger' };
            });

            const updateUrl = (nodeId) => {
                const url = new URL(window.location.href);
                if (nodeId) {
                    url.searchParams.set('nodeId', nodeId);
                } else {
                    url.searchParams.delete('nodeId');
                }
                window.history.replaceState(window.history.state || {}, '', url);
            };

            const validateSelectedTarget = () => {
                const type = targetType.value;
                const val = targetValue.value;

                if (type === 'services') {
                    const serviceNodes = nodes.value.filter((n) => !n.console);
                    const ok = serviceNodes.some((n) => n.hasCommandManager !== false && n.status?.toUpperCase() !== 'DEAD');
                    errorState.value = ok ? null : { type: 'unsupported-group', name: 'Service Nodes' };
                    return ok;
                }
                if (type === 'all') {
                    const ok = nodes.value.some((n) => n.hasCommandManager !== false && n.status?.toUpperCase() !== 'DEAD');
                    errorState.value = ok ? null : { type: 'unsupported-group', name: 'Cluster' };
                    return ok;
                }
                if (type === 'group') {
                    if (!val) {
                        errorState.value = null;
                        return true;
                    }
                    const groupNodes = nodes.value.filter((n) => n.group === val);
                    const ok = groupNodes.some((n) => n.hasCommandManager !== false && n.status?.toUpperCase() !== 'DEAD');
                    errorState.value = ok ? null : { type: 'unsupported-group', name: val };
                    return ok;
                }
                if (type === 'node') {
                    if (!val) {
                        errorState.value = null;
                        return true;
                    }
                    const nodeInfo = nodes.value.find((n) => n.id === val);
                    if (nodeInfo && nodeInfo.hasCommandManager === false) {
                        errorState.value = { type: 'unsupported-node', name: val };
                        return false;
                    }
                    const isDead = nodeInfo && nodeInfo.status && nodeInfo.status.toUpperCase() === 'DEAD';
                    if (isGatewayMode.value) {
                        if (isDead) {
                            errorState.value = { type: 'unreachable-node', name: val };
                            return false;
                        }
                        errorState.value = null;
                        return true;
                    }
                    const st = directClientStates[val];
                    if (st && st.failed) {
                        errorState.value = { type: 'unreachable-node', name: val };
                        return false;
                    }
                    errorState.value = null;
                    return true;
                }
                errorState.value = null;
                return true;
            };

            const syncTargetSelection = (preserveExisting = true) => {
                const type = targetType.value;
                if (type === 'services' || type === 'all') {
                    targetValue.value = '';
                    updateUrl(null);
                } else if (type === 'group') {
                    const groups = groupOptions.value.map((g) => g.value);
                    if (!preserveExisting || !groups.includes(targetValue.value)) {
                        targetValue.value = groups[0] || '';
                    }
                    updateUrl(null);
                } else {
                    const nodeIds = nodes.value.map((n) => n.id);
                    let nextId = null;
                    if (preserveExisting && targetValue.value && nodeIds.includes(targetValue.value)) {
                        nextId = targetValue.value;
                    } else if (initialTargetNodeId.value && nodeIds.includes(initialTargetNodeId.value)) {
                        nextId = initialTargetNodeId.value;
                    } else if (nodeIds.length > 0) {
                        nextId = nodeIds[0];
                    }
                    targetValue.value = nextId || '';
                    updateUrl(nextId);
                }
                validateSelectedTarget();
            };

            const refreshNodeList = async () => {
                try {
                    const response = await fetch(`${basePath}/cluster/commands/list`);
                    const res = await response.json();
                    if (res.success && Array.isArray(res.data)) {
                        nodes.value = res.data;
                        syncTargetSelection(true);
                    }
                } catch (err) {
                    console.error('Failed to refresh node list:', err);
                }
            };

            const onTargetTypeChange = async (forceRefresh = false) => {
                if (forceRefresh) {
                    await refreshNodeList();
                } else {
                    syncTargetSelection(false);
                }
            };

            const onTargetValueChange = () => {
                if (targetType.value === 'node') {
                    updateUrl(targetValue.value || null);
                }
                validateSelectedTarget();
            };

            const loadTemplate = (key) => {
                if (COMMAND_TEMPLATES[key]) {
                    commandText.value = COMMAND_TEMPLATES[key];
                }
            };

            const dispatchCommand = () => {
                const apon = commandText.value.trim();
                if (!apon) return;

                if (permissions.value.isDemo) {
                    let commandVal = '';
                    let transletVal = '';
                    for (let line of apon.split('\n')) {
                        line = line.trim();
                        if (line.startsWith('command:')) {
                            commandVal = line.substring(8).trim().replace(/['"]/g, '');
                        }
                        if (line.startsWith('translet:')) {
                            transletVal = line.substring(9).trim().replace(/['"]/g, '');
                        }
                    }

                    if (commandVal !== 'sysinfo' && commandVal !== 'translet') {
                        alert('Demo users are only allowed to execute "sysinfo" or "translet" commands.');
                        return;
                    }
                    if (commandVal === 'translet' && transletVal !== 'demo/commands/hello') {
                        alert('Only "demo/commands/hello" translet can be executed in the demo environment.');
                        return;
                    }
                }

                if (!validateSelectedTarget()) {
                    return;
                }

                let targetDisplay = 'All Service Nodes';
                if (targetType.value === 'all') targetDisplay = 'All Nodes in Cluster';
                else if (targetType.value === 'group') targetDisplay = `Group: ${targetValue.value}`;
                else if (targetType.value === 'node') targetDisplay = `Node: ${targetValue.value}`;

                const cmdId = `cmd_${Date.now()}`;
                const newCmd = {
                    id: cmdId,
                    time: new Date().toLocaleTimeString(),
                    target: targetDisplay,
                    content: apon,
                    status: 'queued',
                    result: []
                };

                commandHistory.value.unshift(newCmd);
                selectedCommandId.value = cmdId;
                errorState.value = null;

                const message = {
                    header: 'execute',
                    requestId: cmdId,
                    command: apon
                };
                if (targetType.value === 'node') message.targetNodeId = targetValue.value;
                if (targetType.value === 'group') message.targetGroup = targetValue.value;
                if (targetType.value === 'all') message.targetAll = true;
                if (targetType.value === 'services') message.targetServices = true;

                if (isGatewayMode.value) {
                    const gwClient = directClients[initialTargetNodeId.value || myNodeId.value];
                    if (gwClient) {
                        gwClient.sendMessage(message);
                    }
                } else {
                    let targetsToSend = [];
                    if (targetType.value === 'node') {
                        targetsToSend.push(targetValue.value);
                    } else if (targetType.value === 'group') {
                        targetsToSend = nodes.value.filter((n) => n.group === targetValue.value).map((n) => n.id);
                    } else if (targetType.value === 'services') {
                        targetsToSend = nodes.value.filter((n) => !n.console).map((n) => n.id);
                    } else {
                        targetsToSend = nodes.value.map((n) => n.id);
                    }

                    targetsToSend.forEach((id) => {
                        const c = directClients[id];
                        if (c && c.established) {
                            c.sendMessage({ ...message, targetNodeId: id });
                        }
                    });
                }
            };

            const clearHistory = () => {
                commandHistory.value = [];
                selectedCommandId.value = null;
                errorState.value = null;
                placeholderMessage.value = 'History cleared.';
            };

            const copyEntireResult = () => {
                const cmd = selectedCommand.value;
                if (!cmd || !cmd.result || cmd.result.length === 0) return;

                const text = cmd.result.map((res) => {
                    let nodeText = '';
                    if (res.nodeId) nodeText += `[Node: ${res.nodeId}]\n`;
                    nodeText += res.text || '';
                    if (res.error) nodeText += `[ERROR] ${res.error}\n`;
                    return nodeText;
                }).join('\n');

                copy(text);
            };

            const createCallbacksForNode = (nodeInfo) => ({
                token: nodeInfo.token,
                onClose: (event) => {
                    const targetNode = nodes.value.find((n) => n.id === nodeInfo.id);
                    if (targetNode && isDirectMode.value) {
                        targetNode.status = 'DEAD';
                    }

                    if (isGatewayMode.value) {
                        gatewayState.value = {
                            status: event && event.code === 1003 ? 'session_expired' : 'disconnected',
                            retryCount: 0,
                            maxRetries: 0
                        };
                    } else {
                        directClientStates[nodeInfo.id] = { established: false, retrying: false, failed: false };
                    }

                    commandHistory.value.forEach((cmd) => {
                        if (cmd.status === 'queued') {
                            if (cmd.content.includes('command: restart')) {
                                cmd.status = 'completed';
                                cmd.result = [{
                                    nodeId: null,
                                    text: 'Restart command dispatched. Connection lost as expected.'
                                }];
                            } else {
                                cmd.status = 'failed';
                                cmd.result = [{
                                    nodeId: nodeInfo.id,
                                    text: 'Connection closed before response was received.',
                                    error: 'Connection closed'
                                }];
                            }
                        }
                    });
                },
                onRetry: (count, max) => {
                    if (isGatewayMode.value) {
                        gatewayState.value = { status: 'reconnecting', retryCount: count, maxRetries: max };
                    } else {
                        directClientStates[nodeInfo.id] = { established: false, retrying: true, failed: false };
                    }
                },
                onFailed: () => {
                    const targetNode = nodes.value.find((n) => n.id === nodeInfo.id);
                    if (targetNode) {
                        targetNode.status = 'DEAD';
                    }

                    if (isGatewayMode.value) {
                        gatewayState.value = { status: 'disconnected', retryCount: 0, maxRetries: 0 };
                        errorState.value = { type: 'unreachable-node', name: nodeInfo.id };
                    } else {
                        directClientStates[nodeInfo.id] = { established: false, retrying: false, failed: true };
                        validateSelectedTarget();
                    }
                },
                onEstablished: () => {
                    const targetNode = nodes.value.find((n) => n.id === nodeInfo.id);
                    if (targetNode) {
                        targetNode.status = 'LIVE';
                    }

                    if (isGatewayMode.value) {
                        gatewayState.value = { status: 'connected', retryCount: 0, maxRetries: 0 };
                        if (targetType.value === 'node' && targetValue.value) {
                            validateSelectedTarget();
                        }
                    } else {
                        directClientStates[nodeInfo.id] = { established: true, retrying: false, failed: false };
                        validateSelectedTarget();
                    }
                },
                onMessage: (response) => {
                    const header = response.header;
                    const requestId = response.requestId;
                    const nodeId = response.nodeId;
                    const result = response.result;
                    const error = response.error;

                    if (header === 'nodeJoined') {
                        commandHistory.value.forEach((cmd) => {
                            if (cmd.status === 'queued' && cmd.content.includes('command: restart')) {
                                if (cmd.target.includes(nodeId)) {
                                    cmd.status = 'completed';
                                    cmd.result = [{
                                        nodeId,
                                        text: 'Node restarted and rejoined the cluster.'
                                    }];
                                }
                            }
                        });
                        refreshNodeList();
                        return;
                    }

                    if (header === 'nodeLeft') {
                        refreshNodeList();
                        return;
                    }

                    const target = commandHistory.value.find((c) => c.id === requestId)
                        || commandHistory.value.find((c) => c.status === 'queued');
                    if (!target) return;

                    let text = '';
                    let hasFailed = false;
                    if (result !== undefined && result !== null) {
                        text = `${result}\n`;
                        if (String(result).includes('[FAILED]')) {
                            hasFailed = true;
                        }
                    }

                    target.result.push({
                        nodeId: nodeId || null,
                        text,
                        error: error || null,
                        isFailed: hasFailed
                    });

                    const hasSuccessNode = target.result.some((r) => !r.isFailed && !r.error);
                    const hasFailedNode = target.result.some((r) => r.isFailed || r.error);
                    if (hasSuccessNode && hasFailedNode) {
                        target.status = 'partial';
                    } else if (hasFailedNode) {
                        target.status = 'failed';
                    } else {
                        target.status = 'completed';
                    }
                }
            });

            const startClients = (token) => {
                stopAll();
                if (isGatewayMode.value) {
                    const gwId = initialTargetNodeId.value || myNodeId.value;
                    const targetNode = nodes.value.find((n) => n.id === gwId);
                    const nodeInfo = {
                        id: gwId,
                        port: null,
                        token,
                        endpoint: {
                            path: `${basePath}/nodes/${gwId}`,
                            mode: targetNode?.endpoint ? targetNode.endpoint.mode : null
                        }
                    };
                    directClients[gwId] = connectClient(nodeInfo, createCallbacksForNode(nodeInfo), 'commands');
                } else {
                    nodes.value.forEach((n) => {
                        directClientStates[n.id] = { established: false, retrying: false, failed: false };
                        const nodeInfo = {
                            id: n.id,
                            port: n.port,
                            token,
                            endpoint: {
                                path: `${basePath}/nodes/${n.id}`,
                                mode: n.endpoint ? n.endpoint.mode : null
                            }
                        };
                        directClients[n.id] = connectClient(nodeInfo, createCallbacksForNode(nodeInfo), 'commands');
                    });
                }
            };

            onMounted(async () => {
                let initial = readSsrInitialState();
                if (!initial) {
                    const params = new URLSearchParams();
                    if (isPopup) params.set('layout', 'popup');
                    if (initialTargetNodeId.value) params.set('nodeId', initialTargetNodeId.value);
                    const queryStr = params.toString();
                    const response = await fetch(`${basePath}/cluster/commands/init${queryStr ? '?' + queryStr : ''}`);
                    const res = await response.json();
                    initial = res.success ? res.data : res;
                }

                clusterMode.value = initial.clusterMode || 'direct';
                myNodeId.value = initial.myNodeId || '';
                nodes.value = initial.nodes || [];
                if (initial.targetNodeId) {
                    initialTargetNodeId.value = initial.targetNodeId;
                }
                if (initial.permissions) {
                    permissions.value = initial.permissions;
                }

                targetType.value = initialTargetNodeId.value ? 'node' : 'services';
                syncTargetSelection(false);
                loading.value = false;

                if (permissions.value.canExecuteCommands) {
                    const token = await fetchToken();
                    startClients(token);
                }
            });

            return {
                isPopup,
                loading,
                clusterMode,
                isGatewayMode,
                nodes,
                permissions,
                targetType,
                targetValue,
                groupOptions,
                groupedNodeOptions,
                flatNodeOptions,
                commandText,
                commandHistory,
                selectedCommandId,
                selectedCommand,
                placeholderMessage,
                errorState,
                connectionIndicator,
                copied,
                getHistoryStatusClass,
                onTargetTypeChange,
                onTargetValueChange,
                loadTemplate,
                dispatchCommand,
                clearHistory,
                copyEntireResult
            };
        },
        template: `
            <div v-if="loading" class="text-center py-5 text-muted">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div>
                Loading Remote Commands...
            </div>
            <div v-else-if="!permissions.canExecuteCommands" class="alert alert-danger my-4">
                <h4 class="alert-heading"><i class="bi bi-exclamation-triangle-fill"></i> Access Denied</h4>
                <p class="mb-0">You do not have permission to access this page.</p>
            </div>
            <template v-else>
                <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-3 mb-3">
                    <div>
                        <h3 v-if="!isPopup" class="fw-bold mb-1">Remote Commands</h3>
                        <p class="text-muted mb-0 small">Execute remote commands and inspect real-time outputs across cluster nodes.</p>
                    </div>
                    <div class="d-flex justify-content-end align-items-center gap-2">
                        <div class="d-flex flex-nowrap align-items-center gap-2">
                            <span class="text-muted text-nowrap small">Cluster Mode:</span>
                            <span class="fw-bold text-primary">{{ clusterMode.toUpperCase() }}</span>
                        </div>
                    </div>
                </div>

                <div class="card target-selector">
                    <div class="row align-items-center g-2 md-g-3">
                        <div class="col-12 col-sm-auto">
                            <label class="fw-bold small text-muted text-uppercase">Target Nodes</label>
                        </div>
                        <div class="col-12 col-md-3">
                            <select id="target-type" v-model="targetType" @change="onTargetTypeChange(false)" class="form-select form-select-sm">
                                <option value="services">All Service Nodes</option>
                                <option value="all">All Nodes in Cluster</option>
                                <option v-if="isGatewayMode" value="group">Specific Group</option>
                                <option value="node">Individual Node</option>
                            </select>
                        </div>
                        <div v-show="targetType === 'group' || targetType === 'node'" class="col-12 col-md-5" id="target-value-container">
                            <select id="target-value" v-model="targetValue" @change="onTargetValueChange" class="form-select form-select-sm">
                                <template v-if="targetType === 'group'">
                                    <option v-for="g in groupOptions"
                                            :key="g.value"
                                            :value="g.value"
                                            :class="{ 'text-secondary': g.unsupported }">
                                        {{ g.label }}
                                    </option>
                                </template>
                                <template v-else-if="targetType === 'node'">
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
                                </template>
                            </select>
                        </div>
                        <div class="col-12 col-md text-end">
                            <span id="connection-indicator" class="badge status-pill" :class="connectionIndicator.badgeClass">{{ connectionIndicator.text }}</span>
                        </div>
                    </div>
                </div>

                <div class="command-container">
                    <!-- Left: History -->
                    <div class="card history-panel">
                        <div class="p-3 bg-body-tertiary border-bottom d-flex justify-content-between align-items-center">
                            <h6 class="fw-bold mb-0">Command History</h6>
                            <button type="button" class="btn btn-sm btn-outline-secondary" @click="clearHistory">Clear</button>
                        </div>
                        <div class="history-list" id="history-list">
                            <div v-if="commandHistory.length === 0" class="text-center text-muted m-3 m-lg-5">
                                No recent commands.
                            </div>
                            <div v-else
                                 v-for="cmd in commandHistory"
                                 :key="cmd.id"
                                 class="history-item"
                                 :class="{ active: selectedCommandId === cmd.id }"
                                 @click="selectedCommandId = cmd.id; errorState = null">
                                <div class="d-flex justify-content-between align-items-start mb-1">
                                    <span class="fw-bold small text-truncate" style="max-width: 180px;">{{ cmd.target }}</span>
                                    <span class="badge status-pill" :class="getHistoryStatusClass(cmd.status)">{{ cmd.status }}</span>
                                </div>
                                <div class="d-flex justify-content-between text-muted" style="font-size: 0.75rem;">
                                    <span class="text-truncate me-2">{{ cmd.content.split('\\n')[0] }}</span>
                                    <span class="flex-shrink-0">{{ cmd.time }}</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Right: Editor & Result -->
                    <div class="editor-panel">
                        <div class="card shadow-sm">
                            <div class="card-body">
                                <div class="d-flex justify-content-between align-items-center mb-3">
                                    <h6 class="fw-bold mb-0">New Command Payload</h6>
                                    <div class="dropdown">
                                        <button class="btn btn-sm btn-outline-secondary dropdown-toggle" type="button" data-bs-toggle="dropdown">
                                            Load Template
                                        </button>
                                        <ul class="dropdown-menu dropdown-menu-end">
                                            <li><a class="dropdown-item" href="javascript:void(0)" @click.prevent="loadTemplate('sysinfo')">System Info</a></li>
                                            <li><a class="dropdown-item" href="javascript:void(0)" @click.prevent="loadTemplate('translet')">Execute Translet</a></li>
                                            <li v-if="!permissions.isDemo"><hr class="dropdown-divider"></li>
                                            <li v-if="permissions.isSuperAdmin"><a class="dropdown-item" href="javascript:void(0)" @click.prevent="loadTemplate('restart')">Restart Daemon</a></li>
                                        </ul>
                                    </div>
                                </div>
                                <textarea id="command-editor" v-model="commandText" class="card command-editor" spellcheck="false"></textarea>
                                <div class="d-flex justify-content-end mt-3">
                                    <button type="button" class="btn btn-primary px-4" @click="dispatchCommand">
                                        <i class="bi bi-send-fill me-2"></i> Dispatch Command
                                    </button>
                                </div>
                            </div>
                        </div>

                        <div class="card result-panel">
                            <h6 class="fw-bold mb-3 border-bottom pb-2">Command Result</h6>
                            <div id="result-view" class="text-muted small font-monospace">
                                <div v-if="errorState?.type === 'unsupported-group'" class="text-center py-4">
                                    <i class="bi bi-dash-circle fs-2 text-secondary mb-2"></i>
                                    <h6 class="fw-bold">Command Management Not Available</h6>
                                    <p class="text-muted small">No active Command Manager nodes found in group <strong>{{ errorState.name }}</strong>.</p>
                                </div>
                                <div v-else-if="errorState?.type === 'unsupported-node'" class="text-center py-4">
                                    <i class="bi bi-dash-circle fs-2 text-secondary mb-2"></i>
                                    <h6 class="fw-bold">Command Management Not Available</h6>
                                    <p class="text-muted small">Node <strong>{{ errorState.name }}</strong> does not have an active Command Manager service.</p>
                                </div>
                                <div v-else-if="errorState?.type === 'unreachable-node'" class="text-center py-4">
                                    <i class="bi bi-exclamation-octagon fs-2 text-danger mb-2"></i>
                                    <h6 class="fw-bold">Target Node Unreachable</h6>
                                    <p class="text-muted small">Node <strong>{{ errorState.name }}</strong> is currently DEAD.</p>
                                    <button type="button" class="btn btn-xs btn-outline-primary" @click="onTargetTypeChange(true)">
                                        <i class="bi bi-arrow-clockwise"></i> Refresh Status
                                    </button>
                                </div>
                                <template v-else-if="selectedCommand">
                                    <div class="mb-3">
                                        <div class="text-muted mb-1 small text-uppercase fw-bold">Target &amp; Payload:</div>
                                        <div class="px-3 py-2 bg-dark rounded-top border-bottom border-secondary small text-warning">Target: {{ selectedCommand.target }}</div>
                                        <pre class="bg-dark text-info px-3 py-2 rounded-bottom mb-0">{{ selectedCommand.content }}</pre>
                                    </div>
                                    <div>
                                        <div class="d-flex justify-content-between align-items-center mb-1">
                                            <div class="text-muted small text-uppercase fw-bold">Execution Result:</div>
                                            <button v-if="selectedCommand.result && selectedCommand.result.length > 0"
                                                    type="button"
                                                    class="btn btn-xs"
                                                    :class="copied ? 'btn-success text-white' : 'btn-outline-secondary'"
                                                    style="padding: 2px 6px; font-size: 0.75rem;"
                                                    @click="copyEntireResult">
                                                <i class="bi me-1" :class="copied ? 'bi-check2' : 'bi-clipboard'"></i>{{ copied ? 'Copied!' : 'Copy All' }}
                                            </button>
                                        </div>
                                        <div class="result-render-container">
                                            <pre v-if="selectedCommand.status === 'queued' && (!selectedCommand.result || selectedCommand.result.length === 0)"
                                                 class="bg-dark text-light p-3 rounded">Wait for response...</pre>
                                            <pre v-else-if="!selectedCommand.result || selectedCommand.result.length === 0"
                                                 class="bg-dark text-light p-3 rounded">No result.</pre>
                                            <div v-else class="node-results-wrapper">
                                                <div v-for="(res, idx) in selectedCommand.result" :key="idx" class="node-result-item">
                                                    <div v-if="res.nodeId"
                                                         class="node-header ms-3 fw-bold"
                                                         :class="(res.isFailed || res.error) ? 'text-danger' : 'text-success'">
                                                        [Node: {{ res.nodeId }}]
                                                    </div>
                                                    <pre class="bg-body mb-2 p-3 rounded border border-secondary" style="max-width: 100%; overflow-x: auto;">{{ (res.text || '') + (res.error ? '[ERROR] ' + res.error + '\\n' : '') }}</pre>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </template>
                                <div v-else>{{ placeholderMessage }}</div>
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
