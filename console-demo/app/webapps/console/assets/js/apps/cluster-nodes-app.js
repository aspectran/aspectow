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

import { createApp, ref, computed, onMounted, onUnmounted } from 'vue';
import { useConsoleClient } from '@console/composables/useConsoleClient.js';

export const meta = {
    title: 'Cluster Nodes',
    group: 'cluster-menu',
    groupLabel: 'Cluster',
    style: 'nodes-page'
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

function getStatusDotClass(status) {
    if (status === 'live') return 'bg-success';
    if (status === 'paused' || status === 'stopping') return 'bg-warning';
    return 'bg-danger';
}

function getStatusTextClass(status) {
    if (status === 'live') return 'text-success';
    if (status === 'paused' || status === 'stopping') return 'text-warning';
    return 'text-danger';
}

function getStatusBadgeClass(status) {
    const s = (status || 'live').toLowerCase();
    if (s === 'live') return 'bg-success-subtle text-success border-success-subtle';
    if (s === 'paused') return 'bg-warning-subtle text-warning border-warning-subtle';
    if (s === 'dead') return 'bg-danger-subtle text-danger border-danger-subtle';
    return 'bg-secondary-subtle text-secondary border-secondary-subtle';
}

const NodeCard = {
    props: {
        nodeInfo: { type: Object, required: true },
        isGatewayMode: { type: Boolean, default: false },
        permissions: { type: Object, default: () => ({}) }
    },
    emits: ['open-appmon', 'open-commands', 'open-audit', 'pause-node', 'resume-node', 'restart-node', 'restart-server'],
    setup(props) {
        const status = computed(() => (props.nodeInfo.status || 'dead').toLowerCase());
        const dotClass = computed(() => getStatusDotClass(status.value));
        const textClass = computed(() => getStatusTextClass(status.value));
        return {
            status,
            dotClass,
            textClass
        };
    },
    template: `
        <div class="card node-card p-3 p-lg-4 h-100" :data-node-id="nodeInfo.id">
            <div class="d-flex justify-content-between align-items-start mb-3">
                <div>
                    <h5 class="fw-bold mb-0">{{ nodeInfo.title }}</h5>
                    <span class="badge bg-secondary node-id-badge mt-1">{{ nodeInfo.id }}</span>
                </div>
                <div class="d-flex flex-column align-items-end">
                    <div class="d-flex align-items-center gap-2">
                        <span class="status-indicator" :class="dotClass"></span>
                        <span class="small fw-bold text-uppercase" :class="textClass">{{ nodeInfo.status }}</span>
                    </div>
                    <span v-if="nodeInfo.console" class="badge bg-info-subtle text-info-emphasis border border-info-subtle mt-1 ms-1">Console</span>
                </div>
            </div>
            <div class="border-top pt-3">
                <div class="row g-2 small">
                    <div class="col-5 text-muted">Host Address</div>
                    <div class="col-7 text-end fw-medium">{{ nodeInfo.host }}</div>
                    <div class="col-5 text-muted">Service Port</div>
                    <div class="col-7 text-end fw-medium">{{ nodeInfo.port }}</div>
                    <template v-if="isGatewayMode">
                        <div class="col-5 text-muted">Node Group</div>
                        <div class="col-7 text-end fw-medium text-truncate" :title="nodeInfo.group || 'N/A'">{{ nodeInfo.group || 'N/A' }}</div>
                    </template>
                </div>
            </div>
            <div class="mt-4 d-flex flex-column flex-sm-row gap-2">
                <a href="javascript:void(0)" @click.prevent="$emit('open-appmon', nodeInfo.id)" class="btn btn-sm btn-outline-secondary flex-grow-1">
                    <i class="bi bi-activity"></i> Metrics
                </a>
                <a v-if="permissions.canExecuteCommands"
                   href="javascript:void(0)"
                   @click.prevent="$emit('open-commands', nodeInfo.id)"
                   class="btn btn-sm btn-outline-secondary flex-grow-1">
                    <i class="bi bi-terminal"></i> Commands
                </a>
                <div v-if="permissions.canManageNodes" class="btn-group flex-grow-1">
                    <button type="button" class="btn btn-sm btn-outline-secondary dropdown-toggle w-100" data-bs-toggle="dropdown" aria-expanded="false">
                        <i class="bi bi-gear"></i> Actions
                    </button>
                    <ul class="dropdown-menu dropdown-menu-end shadow-sm">
                        <li v-show="status === 'live'">
                            <a class="dropdown-item text-warning animate-color" href="javascript:void(0)" @click.prevent="$emit('pause-node', nodeInfo.id)">
                                <i class="bi bi-pause-fill me-1"></i> Pause Node
                            </a>
                        </li>
                        <li v-show="status === 'paused'">
                            <a class="dropdown-item text-success animate-color" href="javascript:void(0)" @click.prevent="$emit('resume-node', nodeInfo.id)">
                                <i class="bi bi-play-fill me-1"></i> Resume Node
                            </a>
                        </li>
                        <li v-if="status === 'live' || status === 'paused'"><hr class="dropdown-divider"></li>
                        <li>
                            <a class="dropdown-item text-primary animate-color" href="javascript:void(0)"
                               @click.prevent="$emit('restart-node', nodeInfo.id)"
                               title="Gracefully recreate ActivityContext and reload classes">
                                <i class="bi bi-arrow-clockwise me-1"></i> Restart Service <span class="badge bg-primary-subtle text-primary border border-primary-subtle small ms-1">Hot</span>
                            </a>
                        </li>
                        <li>
                            <a class="dropdown-item text-danger animate-color" href="javascript:void(0)"
                               @click.prevent="$emit('restart-server', nodeInfo.id)"
                               title="Fully restart the OS daemon/service process and JVM">
                                <i class="bi bi-power me-1"></i> Restart Server <span class="badge bg-danger-subtle text-danger border border-danger-subtle ms-1">Cold</span>
                            </a>
                        </li>
                        <template v-if="permissions.canViewAudit">
                            <li><hr class="dropdown-divider"></li>
                            <li>
                                <a class="dropdown-item text-body-secondary animate-color" href="javascript:void(0)"
                                   @click.prevent="$emit('open-audit', nodeInfo.id)"
                                   title="View build &amp; deployment audit history for this node">
                                    <i class="bi bi-shield-check me-1"></i> Audit Trail
                                </a>
                            </li>
                        </template>
                    </ul>
                </div>
            </div>
        </div>
    `
};

export function mount(container, routeContext) {
    const basePath = routeContext.basePath || '';
    const isPopup = document.body.classList.contains('popup') || routeContext.query?.layout === 'popup';

    const app = createApp({
        components: { NodeCard },
        setup() {
            const { connectClient } = useConsoleClient(basePath);

            const loading = ref(true);
            const refreshing = ref(false);
            const clusterMode = ref('');
            const nodes = ref([]);
            const groups = ref([]);
            const gatewayNode = ref(null);
            const permissions = ref({
                canViewNodes: true,
                canManageNodes: false,
                canExecuteCommands: false,
                canViewAudit: false,
                isDemo: false
            });

            const searchQuery = ref('');
            const activeTab = ref('all');

            // Bulk control modal state
            const bulkModalRef = ref(null);
            const bulkAction = ref('pause');
            const bulkExcludeConsole = ref(true);
            const selectedBulkNodes = ref([]);
            const bulkExecuting = ref(false);

            const recoveryTimers = new Set();

            const isGatewayMode = computed(() => clusterMode.value === 'gateway');
            const isDirectMode = computed(() => clusterMode.value !== 'gateway');
            const hasConsoleNodes = computed(() => nodes.value.some((n) => n.console));
            const isPauseResumeAction = computed(() => bulkAction.value === 'pause' || bulkAction.value === 'resume');
            const effectiveExcludeConsole = computed(() => isPauseResumeAction.value || bulkExcludeConsole.value);

            const matchesSearch = (n) => {
                const q = searchQuery.value.trim().toLowerCase();
                if (!q) return true;
                return [n.id, n.title, n.host, n.group]
                    .some((val) => (val || '').toString().toLowerCase().includes(q));
            };

            const filteredNodes = computed(() => nodes.value.filter(matchesSearch));

            const groupedNodesMap = computed(() => {
                const map = {};
                for (const n of nodes.value) {
                    const g = n.group || 'Ungrouped';
                    if (!map[g]) map[g] = [];
                    map[g].push(n);
                }
                return map;
            });

            const getFilteredGroupNodes = (groupId) => {
                const list = groupedNodesMap.value[groupId] || [];
                return list.filter(matchesSearch);
            };

            const getGroupCount = (groupId) => {
                return (groupedNodesMap.value[groupId] || []).length;
            };

            const bulkNodeGroups = computed(() => {
                const map = {};
                for (const n of nodes.value) {
                    const g = n.group || 'Ungrouped';
                    if (!map[g]) map[g] = [];
                    map[g].push(n);
                }
                return Object.entries(map).map(([name, items]) => ({ name, items }));
            });

            const isNodeDisabledForBulk = (n) => {
                return Boolean(n.console) && effectiveExcludeConsole.value;
            };

            const isGroupChecked = (groupItems) => {
                const enabled = groupItems.filter((n) => !isNodeDisabledForBulk(n));
                if (enabled.length === 0) return false;
                return enabled.every((n) => selectedBulkNodes.value.includes(n.id));
            };

            const toggleBulkGroup = (groupItems, checked) => {
                const enabledIds = groupItems.filter((n) => !isNodeDisabledForBulk(n)).map((n) => n.id);
                const next = new Set(selectedBulkNodes.value);
                if (checked) {
                    enabledIds.forEach((id) => next.add(id));
                } else {
                    enabledIds.forEach((id) => next.delete(id));
                }
                selectedBulkNodes.value = Array.from(next);
            };

            const selectAllBulk = () => {
                selectedBulkNodes.value = nodes.value
                    .filter((n) => !isNodeDisabledForBulk(n))
                    .map((n) => n.id);
            };

            const deselectAllBulk = () => {
                selectedBulkNodes.value = [];
            };

            const onBulkOptionChange = () => {
                if (effectiveExcludeConsole.value) {
                    const consoleIds = new Set(nodes.value.filter((n) => n.console).map((n) => n.id));
                    selectedBulkNodes.value = selectedBulkNodes.value.filter((id) => !consoleIds.has(id));
                }
            };

            const openBulkModal = () => {
                selectedBulkNodes.value = [];
                bulkAction.value = 'pause';
                bulkExcludeConsole.value = true;
                if (bulkModalRef.value && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                    bootstrap.Modal.getOrCreateInstance(bulkModalRef.value).show();
                }
            };

            const updateNodeStatus = (nodeUpdate) => {
                if (!nodeUpdate || !nodeUpdate.id) return;
                const target = nodes.value.find((n) => n.id === nodeUpdate.id);
                if (target) {
                    if (nodeUpdate.status) {
                        target.status = nodeUpdate.status;
                    }
                } else {
                    refreshNodeList();
                }
            };

            const refreshNodeList = async () => {
                refreshing.value = true;
                try {
                    const res = await fetch(`${basePath}/cluster/nodes/list`);
                    const data = await res.json();
                    if (data.success && Array.isArray(data.data)) {
                        nodes.value = data.data;
                    }
                } catch (err) {
                    console.error('Failed to refresh node list:', err);
                } finally {
                    setTimeout(() => {
                        refreshing.value = false;
                    }, 300);
                }
            };

            const openAppMon = (nodeId) => {
                const url = `${basePath}/appmon/dashboard/popup/?nodeId=${encodeURIComponent(nodeId)}`;
                const name = `appmon_dashboard_popup_${nodeId.replace(/[^a-zA-Z0-9]/g, '_')}`;
                const features = 'width=1500,height=1045,menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes';
                const popup = openConsolePopup(url, name, features);
                if (popup) {
                    popup.focus();
                } else {
                    alert('Please allow popups for this site.');
                }
            };

            const openCommands = (nodeId) => {
                const url = `${basePath}/cluster/commands/popup/?nodeId=${encodeURIComponent(nodeId)}`;
                const name = `cluster_commands_popup_${nodeId.replace(/[^a-zA-Z0-9]/g, '_')}`;
                openConsolePopup(url, name);
            };

            const openAudit = (nodeId) => {
                const url = `${basePath}/cluster/build/audit/?nodeId=${encodeURIComponent(nodeId)}&layout=popup`;
                const name = `cluster_audit_popup_${nodeId.replace(/[^a-zA-Z0-9]/g, '_')}`;
                openConsolePopup(url, name);
            };

            const pollNodeRecovery = (nodeId) => {
                let attempts = 0;
                const maxAttempts = 40;
                const timerId = setInterval(async () => {
                    attempts++;
                    try {
                        const response = await fetch(`${basePath}/cluster/build/health/${encodeURIComponent(nodeId)}`);
                        const res = await response.json();
                        if (res.success && res.data && res.data.alive) {
                            clearInterval(timerId);
                            recoveryTimers.delete(timerId);
                            updateNodeStatus({ id: nodeId, status: 'live' });
                        } else if (attempts >= maxAttempts) {
                            clearInterval(timerId);
                            recoveryTimers.delete(timerId);
                        }
                    } catch {
                        if (attempts >= maxAttempts) {
                            clearInterval(timerId);
                            recoveryTimers.delete(timerId);
                        }
                    }
                }, 2000);
                recoveryTimers.add(timerId);
            };

            const dispatchNodeAction = async (nodeId, actionPath, confirmMsg, demoMsg, onSuccess) => {
                if (permissions.value.isDemo) {
                    alert(demoMsg);
                    return;
                }
                if (!confirm(confirmMsg)) return;

                try {
                    const response = await fetch(`${basePath}/cluster/nodes/${encodeURIComponent(nodeId)}/${actionPath}`, {
                        method: 'POST'
                    });
                    if (response.status === 403) {
                        throw new Error(`Access Denied: Demo users are not allowed to ${actionPath} node.`);
                    }
                    if (!response.ok) {
                        throw new Error(`HTTP error ${response.status}`);
                    }
                    const res = await response.json();
                    if (res.success) {
                        if (onSuccess) onSuccess();
                    } else {
                        alert(`Failed to dispatch command: ${res.error ? res.error.message : 'Unknown error'}`);
                    }
                } catch (err) {
                    console.error(`Error dispatching ${actionPath}:`, err);
                    alert(err.message || 'Error communicating with the server.');
                }
            };

            const restartNode = (nodeId) => dispatchNodeAction(
                nodeId,
                'restart-service',
                `Are you sure you want to restart the service on node '${nodeId}'?\n\nThis will recreate the ActivityContext and reload classes without stopping the JVM process.`,
                'Restarting service is not allowed in the demo environment.',
                () => updateNodeStatus({ id: nodeId, status: 'stopping' })
            );

            const restartServer = (nodeId) => dispatchNodeAction(
                nodeId,
                'restart-server',
                `Are you sure you want to reboot the server process on node '${nodeId}'?\n\nWarning: This will terminate the OS daemon process and restart the JVM. The node will be temporarily offline until JVM reboot completes.`,
                'Restarting server is not allowed in the demo environment.',
                () => {
                    updateNodeStatus({ id: nodeId, status: 'stopping' });
                    pollNodeRecovery(nodeId);
                }
            );

            const pauseNode = (nodeId) => dispatchNodeAction(
                nodeId,
                'pause',
                `Are you sure you want to pause node '${nodeId}'?`,
                'Pausing nodes is not allowed in the demo environment.'
            );

            const resumeNode = (nodeId) => dispatchNodeAction(
                nodeId,
                'resume',
                `Are you sure you want to resume node '${nodeId}'?`,
                'Resuming nodes is not allowed in the demo environment.'
            );

            const executeBulkAction = async () => {
                if (permissions.value.isDemo) {
                    alert('Bulk node actions are not allowed in the demo environment.');
                    return;
                }

                const action = bulkAction.value;
                const consoleIds = new Set(nodes.value.filter((n) => n.console).map((n) => n.id));
                const targetIds = selectedBulkNodes.value.filter((id) => !(effectiveExcludeConsole.value && consoleIds.has(id)));

                if (targetIds.length === 0) {
                    alert('Please select at least one target node.');
                    return;
                }

                const actionName = (action === 'restart-service' || action === 'restart')
                    ? 'RESTART SERVICE'
                    : (action === 'restart-server' ? 'RESTART SERVER' : action.toUpperCase());

                if (!confirm(`Are you sure you want to execute '${actionName}' on ${targetIds.length} selected node(s)?`)) {
                    return;
                }

                bulkExecuting.value = true;
                const formData = new URLSearchParams();
                formData.append('action', action);
                targetIds.forEach((nid) => formData.append('nodeIds', nid));

                try {
                    const response = await fetch(`${basePath}/cluster/nodes/bulk-action`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8'
                        },
                        body: formData.toString()
                    });
                    if (response.status === 403) {
                        throw new Error('Access Denied: You do not have permission to execute this bulk action.');
                    }
                    if (!response.ok) {
                        throw new Error(`HTTP error ${response.status}`);
                    }
                    const res = await response.json();

                    if (bulkModalRef.value && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                        bootstrap.Modal.getInstance(bulkModalRef.value)?.hide();
                    }

                    if (res.success && res.data) {
                        const successNodes = res.data.successNodes || [];
                        const failedNodes = res.data.failedNodes || [];

                        successNodes.forEach((nodeId) => {
                            if (action === 'restart-service' || action === 'restart' || action === 'restart-server') {
                                updateNodeStatus({ id: nodeId, status: 'stopping' });
                                if (action === 'restart-server') {
                                    pollNodeRecovery(nodeId);
                                }
                            } else if (action === 'pause') {
                                updateNodeStatus({ id: nodeId, status: 'paused' });
                            } else if (action === 'resume') {
                                updateNodeStatus({ id: nodeId, status: 'live' });
                            }
                        });

                        if (failedNodes.length === 0) {
                            alert(`Successfully dispatched '${actionName}' command to all ${successNodes.length} node(s).`);
                        } else {
                            const failedDetails = failedNodes.map((r) => `${r.nodeId}: ${r.error || 'Failed'}`).join('\n');
                            alert(`Dispatched '${actionName}' command to ${successNodes.length} node(s). ${failedNodes.length} node(s) failed:\n${failedDetails}`);
                        }
                    } else {
                        alert(`Failed to execute bulk action: ${res.error ? res.error.message : 'Unknown error'}`);
                    }
                } catch (err) {
                    console.error('Error executing bulk action:', err);
                    alert(err.message || 'Error communicating with the server.');
                } finally {
                    bulkExecuting.value = false;
                }
            };

            const startMonitoringClients = () => {
                const createCallbacks = (targetNode) => ({
                    onOpen: () => {
                        if (targetNode.status !== 'paused') {
                            targetNode.status = 'live';
                            updateNodeStatus(targetNode);
                        }
                    },
                    onClose: () => {
                        targetNode.status = 'dead';
                        updateNodeStatus(targetNode);
                    },
                    onFailed: () => {
                        targetNode.status = 'dead';
                        updateNodeStatus(targetNode);
                    },
                    onEstablished: () => {
                        if (targetNode.status !== 'paused') {
                            targetNode.status = 'live';
                            updateNodeStatus(targetNode);
                        }
                        if (isGatewayMode.value) {
                            refreshNodeList();
                        }
                    },
                    onMessage: (response) => {
                        if (response.error) {
                            console.error('Received error message:', response.error);
                            return;
                        }
                        if (response.node) {
                            updateNodeStatus(response.node);
                        }
                    }
                });

                if (isDirectMode.value) {
                    nodes.value.forEach((n) => {
                        const targetNode = {
                            id: n.id,
                            port: n.port,
                            status: n.status,
                            endpoint: {
                                path: `${basePath}/nodes/${n.id}`,
                                mode: n.endpoint ? n.endpoint.mode : null
                            }
                        };
                        connectClient(targetNode, createCallbacks(targetNode), '');
                    });
                } else if (gatewayNode.value) {
                    const gw = {
                        ...gatewayNode.value,
                        endpoint: {
                            ...(gatewayNode.value.endpoint || {}),
                            path: `${basePath}/nodes/${gatewayNode.value.id}`
                        }
                    };
                    connectClient(gw, createCallbacks(gw), '');
                }
            };

            onMounted(async () => {
                let initial = readSsrInitialState();
                if (!initial) {
                    const layoutParam = isPopup ? '?layout=popup' : '';
                    const response = await fetch(`${basePath}/cluster/nodes/init${layoutParam}`);
                    const res = await response.json();
                    initial = res.success ? res.data : res;
                }

                clusterMode.value = initial.clusterMode || 'direct';
                nodes.value = initial.nodes || [];
                groups.value = initial.groups || [];
                gatewayNode.value = initial.node || null;
                if (initial.permissions) {
                    permissions.value = initial.permissions;
                }
                loading.value = false;

                if (permissions.value.canViewNodes) {
                    startMonitoringClients();
                }
            });

            onUnmounted(() => {
                recoveryTimers.forEach((timerId) => clearInterval(timerId));
                recoveryTimers.clear();
            });

            return {
                isPopup,
                loading,
                refreshing,
                clusterMode,
                isGatewayMode,
                nodes,
                groups,
                permissions,
                searchQuery,
                activeTab,
                filteredNodes,
                bulkModalRef,
                bulkAction,
                bulkExcludeConsole,
                selectedBulkNodes,
                bulkExecuting,
                hasConsoleNodes,
                isPauseResumeAction,
                bulkNodeGroups,
                getFilteredGroupNodes,
                getGroupCount,
                getStatusBadgeClass,
                isNodeDisabledForBulk,
                isGroupChecked,
                toggleBulkGroup,
                selectAllBulk,
                deselectAllBulk,
                onBulkOptionChange,
                openBulkModal,
                refreshNodeList,
                openAppMon,
                openCommands,
                openAudit,
                pauseNode,
                resumeNode,
                restartNode,
                restartServer,
                executeBulkAction
            };
        },
        template: `
            <div v-if="loading" class="text-center py-5 text-muted">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div>
                Loading cluster nodes...
            </div>
            <div v-else-if="!permissions.canViewNodes" class="alert alert-danger my-4">
                <h4 class="alert-heading"><i class="bi bi-exclamation-triangle-fill"></i> Access Denied</h4>
                <p class="mb-0">You do not have permission to access this page.</p>
            </div>
            <template v-else>
                <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-3 mb-3">
                    <div>
                        <h3 v-if="!isPopup" class="fw-bold mb-1">Cluster Nodes</h3>
                        <p class="text-muted mb-0 small">Monitor and manage all active instances in the cluster.</p>
                    </div>
                    <div class="d-flex flex-column align-items-end justify-content-end gap-2">
                        <div class="d-flex flex-nowrap align-items-center gap-2">
                            <span class="text-muted text-nowrap small">Cluster Mode:</span>
                            <span class="fw-bold text-primary">{{ clusterMode.toUpperCase() }}</span>
                        </div>
                        <div class="d-flex flex-wrap flex-sm-nowrap justify-content-end align-items-center gap-2">
                            <div class="input-group input-group-sm" style="max-width: 260px;">
                                <span class="input-group-text"><i class="bi bi-search"></i></span>
                                <input type="text" v-model="searchQuery" id="node-search" class="form-control" placeholder="Search nodes...">
                            </div>
                            <button v-if="permissions.canManageNodes"
                                    id="bulk-ctrl-btn"
                                    type="button"
                                    class="btn btn-outline-warning btn-sm text-nowrap"
                                    @click="openBulkModal">
                                <i class="bi bi-sliders me-1"></i> Bulk Control
                            </button>
                            <button type="button" class="btn btn-outline-primary btn-sm text-nowrap" @click="refreshNodeList">
                                <i class="bi bi-arrow-clockwise" :class="{ spin: refreshing }"></i> Refresh
                            </button>
                        </div>
                    </div>
                </div>

                <template v-if="isGatewayMode && groups.length > 0">
                    <ul class="nav nav-btn-tabs mb-3" id="clusterTabs" role="tablist">
                        <li class="nav-item" role="presentation">
                            <button class="nav-link"
                                    :class="{ active: activeTab === 'all' }"
                                    type="button"
                                    role="tab"
                                    @click="activeTab = 'all'">
                                All Nodes <span class="badge bg-body-secondary text-body-secondary ms-auto">{{ nodes.length }}</span>
                            </button>
                        </li>
                        <li v-for="group in groups" :key="group.id" class="nav-item" role="presentation">
                            <button class="nav-link"
                                    :class="{ active: activeTab === group.id }"
                                    type="button"
                                    role="tab"
                                    @click="activeTab = group.id">
                                <span>{{ group.title }}</span>
                                <span class="badge bg-body-secondary text-body-secondary ms-auto">{{ getGroupCount(group.id) }}</span>
                            </button>
                        </li>
                    </ul>

                    <div v-if="activeTab === 'all'">
                        <div v-if="filteredNodes.length === 0" class="text-center py-5">
                            <i class="bi bi-search fs-1 text-muted mb-3"></i>
                            <h5 class="fw-bold">No nodes match your search</h5>
                        </div>
                        <div v-else class="row g-3">
                            <div v-for="nodeItem in filteredNodes" :key="nodeItem.id" class="col-md-6 col-xxl-4">
                                <node-card :node-info="nodeItem"
                                           :is-gateway-mode="isGatewayMode"
                                           :permissions="permissions"
                                           @open-appmon="openAppMon"
                                           @open-commands="openCommands"
                                           @open-audit="openAudit"
                                           @pause-node="pauseNode"
                                           @resume-node="resumeNode"
                                           @restart-node="restartNode"
                                           @restart-server="restartServer"/>
                            </div>
                        </div>
                    </div>

                    <template v-for="group in groups" :key="group.id">
                        <div v-if="activeTab === group.id">
                            <div v-if="group.description" class="mb-3 px-1">
                                <p class="text-muted small mb-0">{{ group.description }}</p>
                            </div>
                            <div v-if="getFilteredGroupNodes(group.id).length === 0" class="text-center py-5">
                                <i class="bi bi-search fs-1 text-muted mb-3"></i>
                                <h5 class="fw-bold">No nodes match your search</h5>
                            </div>
                            <div v-else class="row g-3">
                                <div v-for="nodeItem in getFilteredGroupNodes(group.id)" :key="nodeItem.id" class="col-lg-6 col-xxl-4">
                                    <node-card :node-info="nodeItem"
                                               :is-gateway-mode="isGatewayMode"
                                               :permissions="permissions"
                                               @open-appmon="openAppMon"
                                               @open-commands="openCommands"
                                               @open-audit="openAudit"
                                               @pause-node="pauseNode"
                                               @resume-node="resumeNode"
                                               @restart-node="restartNode"
                                               @restart-server="restartServer"/>
                                </div>
                            </div>
                        </div>
                    </template>
                </template>

                <template v-else>
                    <div v-if="filteredNodes.length === 0" class="text-center py-5">
                        <i class="bi bi-search fs-1 text-muted mb-3"></i>
                        <h5 class="fw-bold">No nodes match your search</h5>
                    </div>
                    <div v-else class="row g-3">
                        <div v-for="nodeItem in filteredNodes" :key="nodeItem.id" class="col-md-6 col-xxl-4">
                            <node-card :node-info="nodeItem"
                                       :is-gateway-mode="isGatewayMode"
                                       :permissions="permissions"
                                       @open-appmon="openAppMon"
                                       @open-commands="openCommands"
                                       @open-audit="openAudit"
                                       @pause-node="pauseNode"
                                       @resume-node="resumeNode"
                                       @restart-node="restartNode"
                                       @restart-server="restartServer"/>
                        </div>
                    </div>
                </template>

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
                                                <div v-if="hasConsoleNodes" class="form-check form-check-inline mb-0 small">
                                                    <input class="form-check-input"
                                                           type="checkbox"
                                                           id="bulk-exclude-console"
                                                           v-model="bulkExcludeConsole"
                                                           :disabled="isPauseResumeAction"
                                                           @change="onBulkOptionChange">
                                                    <label class="form-check-label small fw-medium text-secondary" for="bulk-exclude-console">
                                                        Exclude Console
                                                    </label>
                                                </div>
                                                <button type="button" class="btn btn-link btn-xs text-decoration-none p-0" @click="selectAllBulk">Select All</button>
                                                <button type="button" class="btn btn-link btn-xs text-decoration-none p-0 text-secondary" @click="deselectAllBulk">Deselect All</button>
                                            </div>
                                        </div>
                                        <div class="border rounded p-2 bg-body-tertiary" id="bulk-node-list" style="max-height: 220px; overflow-y: auto;">
                                            <div v-if="nodes.length === 0" class="text-muted small p-2">No nodes available.</div>
                                            <div v-else v-for="grp in bulkNodeGroups" :key="grp.name" class="mb-2">
                                                <div class="form-check fw-bold small text-primary ps-2 pe-2 py-1 bg-body rounded mb-1 border-bottom">
                                                    <input class="form-check-input ms-0 me-2"
                                                           type="checkbox"
                                                           :id="'chk-group-' + grp.name"
                                                           :checked="isGroupChecked(grp.items)"
                                                           @change="toggleBulkGroup(grp.items, $event.target.checked)">
                                                    <label class="form-check-label" :for="'chk-group-' + grp.name">
                                                        <i class="bi bi-folder2-open me-1"></i>{{ grp.name }}
                                                    </label>
                                                </div>
                                                <div class="ms-2">
                                                    <div v-for="n in grp.items"
                                                         :key="n.id"
                                                         class="form-check text-start ps-4 py-1 bulk-node-row"
                                                         :class="{ 'opacity-50': isNodeDisabledForBulk(n) }">
                                                        <input class="form-check-input"
                                                               type="checkbox"
                                                               :value="n.id"
                                                               :id="'chk-' + n.id"
                                                               v-model="selectedBulkNodes"
                                                               :disabled="isNodeDisabledForBulk(n)">
                                                        <label class="form-check-label small" :for="'chk-' + n.id">
                                                            {{ n.title ? n.title + ' (' + n.id + ')' : n.id }}
                                                            <span v-if="n.console" class="badge bg-info-subtle text-info-emphasis border border-info-subtle ms-1">Console</span>
                                                            <span class="badge border ms-2" :class="getStatusBadgeClass(n.status)">{{ (n.status || 'live').toUpperCase() }}</span>
                                                            <span v-if="isNodeDisabledForBulk(n)" class="text-muted ms-1 small">(Not Applicable)</span>
                                                        </label>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="mb-3">
                                        <label class="form-label fw-semibold small text-muted text-uppercase mb-2">2. Action</label>
                                        <div class="row g-2">
                                            <div class="col-sm-6">
                                                <label class="card h-100 p-2 action-card rounded-3 shadow-none" for="bulkActionPause">
                                                    <div class="d-flex align-items-start gap-2">
                                                        <input class="form-check-input mt-1 flex-shrink-0" type="radio" name="bulkAction" id="bulkActionPause" value="pause" v-model="bulkAction" @change="onBulkOptionChange">
                                                        <div class="flex-grow-1">
                                                            <div class="fw-bold text-warning small d-flex align-items-center gap-1 mb-1">
                                                                <i class="bi bi-pause-circle-fill"></i> PAUSE
                                                            </div>
                                                            <div class="text-muted" style="font-size: 0.75rem; line-height: 1.35;">
                                                                Temporarily stop accepting incoming traffic and pause background activities.
                                                            </div>
                                                        </div>
                                                    </div>
                                                </label>
                                            </div>
                                            <div class="col-sm-6">
                                                <label class="card h-100 p-2 action-card rounded-3 shadow-none" for="bulkActionResume">
                                                    <div class="d-flex align-items-start gap-2">
                                                        <input class="form-check-input mt-1 flex-shrink-0" type="radio" name="bulkAction" id="bulkActionResume" value="resume" v-model="bulkAction" @change="onBulkOptionChange">
                                                        <div class="flex-grow-1">
                                                            <div class="fw-bold text-success small d-flex align-items-center gap-1 mb-1">
                                                                <i class="bi bi-play-circle-fill"></i> RESUME
                                                            </div>
                                                            <div class="text-muted" style="font-size: 0.75rem; line-height: 1.35;">
                                                                Resume paused services to accept traffic and reactivate background jobs.
                                                            </div>
                                                        </div>
                                                    </div>
                                                </label>
                                            </div>
                                            <div class="col-sm-6">
                                                <label class="card h-100 p-2 action-card rounded-3 shadow-none" for="bulkActionRestart">
                                                    <div class="d-flex align-items-start gap-2">
                                                        <input class="form-check-input mt-1 flex-shrink-0" type="radio" name="bulkAction" id="bulkActionRestart" value="restart-service" v-model="bulkAction" @change="onBulkOptionChange">
                                                        <div class="flex-grow-1">
                                                            <div class="fw-bold text-primary small d-flex align-items-center gap-1 mb-1">
                                                                <i class="bi bi-arrow-clockwise"></i> RESTART SERVICE
                                                                <span class="badge bg-primary-subtle text-primary border border-primary-subtle ms-1">Hot</span>
                                                            </div>
                                                            <div class="text-muted" style="font-size: 0.75rem; line-height: 1.35;">
                                                                Gracefully recreate ActivityContext and reload classes without stopping the JVM.
                                                            </div>
                                                        </div>
                                                    </div>
                                                </label>
                                            </div>
                                            <div class="col-sm-6">
                                                <label class="card h-100 p-2 action-card rounded-3 shadow-none" for="bulkActionRestartServer">
                                                    <div class="d-flex align-items-start gap-2">
                                                        <input class="form-check-input mt-1 flex-shrink-0" type="radio" name="bulkAction" id="bulkActionRestartServer" value="restart-server" v-model="bulkAction" @change="onBulkOptionChange">
                                                        <div class="flex-grow-1">
                                                            <div class="fw-bold text-danger small d-flex align-items-center gap-1 mb-1">
                                                                <i class="bi bi-power"></i> RESTART SERVER
                                                                <span class="badge bg-danger-subtle text-danger border border-danger-subtle ms-1">Cold</span>
                                                            </div>
                                                            <div class="text-muted" style="font-size: 0.75rem; line-height: 1.35;">
                                                                Completely restart the OS daemon/service process and JVM instance.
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
                                <button type="button"
                                        id="execute-bulk-btn"
                                        class="btn btn-primary btn-sm px-4"
                                        :disabled="bulkExecuting"
                                        @click="executeBulkAction">
                                    <template v-if="bulkExecuting">
                                        <span class="spinner-border spinner-border-sm me-1"></span>Executing...
                                    </template>
                                    <template v-else>Execute Action</template>
                                </button>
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
