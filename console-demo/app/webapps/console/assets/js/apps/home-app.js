import { createApp, ref, reactive, onMounted, onUnmounted } from 'vue';
import { readSsrInitialState } from '@console/utils/console-utils.js';

export const meta = {
    title: 'Aspectow Console',
    group: '',
    groupLabel: '',
    style: 'dashboard-page'
};

export function mount(container, routeContext = {}) {
    const basePath = routeContext.basePath || '';
    let healthAbortController = null;

    const app = createApp({
        setup() {
            const loading = ref(true);
            const loadError = ref('');

            const clusterMode = ref('');
            const myNodeId = ref('');
            const nodes = ref([]);
            const groups = ref([]);
            const groupedNodes = ref({});
            const nodeStatuses = reactive({});

            const permissions = reactive({
                canViewMonitoring: false,
                canViewClusterNodes: false,
                canViewGovernance: false
            });

            function applyState(data) {
                clusterMode.value = data.clusterMode || '';
                myNodeId.value = data.myNodeId || '';
                nodes.value = Array.isArray(data.nodes) ? data.nodes : [];
                groups.value = Array.isArray(data.groups) ? data.groups : [];
                groupedNodes.value = (data.groupedNodes && typeof data.groupedNodes === 'object') ? data.groupedNodes : {};

                for (const n of nodes.value) {
                    if (n && n.id) {
                        nodeStatuses[n.id] = n.status || 'dead';
                    }
                }

                const perms = data.permissions || {};
                permissions.canViewMonitoring = Boolean(perms.canViewMonitoring);
                permissions.canViewClusterNodes = Boolean(perms.canViewClusterNodes);
                permissions.canViewGovernance = Boolean(perms.canViewGovernance);
            }

            function checkDirectNodesHealth() {
                if (clusterMode.value !== 'direct' || nodes.value.length === 0) return;

                healthAbortController = new AbortController();
                const signal = healthAbortController.signal;

                nodes.value.forEach(n => {
                    if (!n || !n.id) return;
                    if (n.id === myNodeId.value) {
                        nodeStatuses[n.id] = 'live';
                        return;
                    }

                    let path = `${basePath}/nodes/${n.id}/ping`;
                    if (n.port && (location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
                        const url = new URL(path, location.href);
                        url.port = n.port;
                        path = url.origin + url.pathname;
                    }

                    fetch(path, { method: 'GET', signal })
                        .then(() => {
                            nodeStatuses[n.id] = 'live';
                        })
                        .catch(err => {
                            if (err && err.name === 'AbortError') return;
                            console.warn('Health check failed for node:', n.id, err);
                            nodeStatuses[n.id] = 'dead';
                        });
                });
            }

            async function loadInitialData() {
                loading.value = true;
                loadError.value = '';
                try {
                    const ssrState = readSsrInitialState();
                    if (ssrState && ssrState.permissions) {
                        applyState(ssrState);
                    } else {
                        const res = await fetch(`${basePath}/home/init`);
                        const json = await res.json();
                        if (json && json.success && json.data) {
                            applyState(json.data);
                        } else {
                            loadError.value = (json && json.error && json.error.message)
                                ? json.error.message : 'Failed to load console home.';
                        }
                    }
                    checkDirectNodesHealth();
                } catch (err) {
                    console.error('Failed to load console home:', err);
                    loadError.value = 'Error occurred while loading console home.';
                } finally {
                    loading.value = false;
                }
            }

            function statusClass(nodeId, fallbackStatus) {
                const status = nodeStatuses[nodeId] || fallbackStatus;
                if (status === 'live') return 'bg-success';
                if (status === 'stopping') return 'bg-warning';
                return 'bg-danger';
            }

            onMounted(() => {
                loadInitialData();
            });

            onUnmounted(() => {
                if (healthAbortController) {
                    healthAbortController.abort();
                    healthAbortController = null;
                }
            });

            return {
                basePath,
                loading,
                loadError,
                clusterMode,
                nodes,
                groups,
                groupedNodes,
                permissions,
                statusClass
            };
        },
        template: `
            <div v-if="loading" class="d-flex justify-content-center align-items-center p-5 text-muted">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div> Loading Console...
            </div>
            <div v-else-if="loadError" class="alert alert-danger m-3">
                <i class="bi bi-exclamation-triangle me-2"></i>{{ loadError }}
            </div>
            <div v-else>
                <div class="mb-4">
                    <h2 class="fw-bold mb-1">Aspectow <span class="text-nowrap">Management Console</span></h2>
                    <p class="text-muted">Welcome to the central control system for your Aspectran application.</p>
                </div>

                <div class="row g-3 mb-4">
                    <!-- Module 1: Operations -->
                    <div class="col-md-4" v-if="permissions.canViewMonitoring">
                        <div class="card stat-card p-3 p-lg-4 d-flex flex-column h-100">
                            <div class="icon-box text-success bg-success-subtle">
                                <i class="bi bi-activity"></i>
                            </div>
                            <h5 class="card-title text-success">Live Monitoring</h5>
                            <p class="card-desc mb-3">Monitor real-time system performance, cluster node health, and traffic metrics.</p>
                            <div class="d-flex flex-column flex-xxl-row flex-wrap gap-2 mt-auto pt-2">
                                <a :href="basePath + '/appmon/dashboard/'" data-spa-route="appmon-dashboard"
                                   class="btn btn-success text-nowrap flex-grow-1 d-inline-flex align-items-center justify-content-center fw-medium">
                                    Open Dashboard <i class="bi bi-arrow-right ms-1"></i>
                                </a>
                                <a :href="basePath + '/cluster/scheduler/'" data-spa-route="cluster-scheduler"
                                   class="btn btn-outline-success text-nowrap flex-grow-1 d-inline-flex align-items-center justify-content-center fw-medium">
                                    Manage Scheduler <i class="bi bi-arrow-right ms-1"></i>
                                </a>
                            </div>
                        </div>
                    </div>

                    <!-- Module 2: Cluster Nodes -->
                    <div class="col-md-4" v-if="permissions.canViewClusterNodes">
                        <div class="card stat-card p-3 p-lg-4 d-flex flex-column h-100">
                            <div class="icon-box text-primary bg-primary-subtle">
                                <i class="bi bi-hdd-network"></i>
                            </div>
                            <h5 class="card-title text-primary">Cluster Nodes</h5>
                            <p class="card-desc mb-3">Monitor cluster topology, manage active node instances, and inspect health status.</p>
                            <div class="d-flex flex-column flex-xxl-row flex-wrap gap-2 mt-auto pt-2">
                                <a :href="basePath + '/cluster/nodes/'" data-spa-route="cluster-nodes"
                                   class="btn btn-primary text-nowrap flex-grow-1 d-inline-flex align-items-center justify-content-center fw-medium">
                                    Manage Nodes <i class="bi bi-arrow-right ms-1"></i>
                                </a>
                                <a :href="basePath + '/cluster/build/'" data-spa-route="cluster-build"
                                   class="btn btn-outline-primary text-nowrap flex-grow-1 d-inline-flex align-items-center justify-content-center fw-medium">
                                    Build &amp; Deployment <i class="bi bi-arrow-right ms-1"></i>
                                </a>
                            </div>
                        </div>
                    </div>

                    <!-- Module 3: Governance -->
                    <div class="col-md-4" v-if="permissions.canViewGovernance">
                        <div class="card stat-card p-3 p-lg-4 d-flex flex-column h-100">
                            <div class="icon-box text-secondary bg-secondary-subtle">
                                <i class="bi bi-person-badge"></i>
                            </div>
                            <h5 class="card-title text-secondary">Identity &amp; Access</h5>
                            <p class="card-desc mb-3">Manage user accounts, assigned roles, and review security-related login history.</p>
                            <div class="d-flex flex-column flex-xxl-row flex-wrap gap-2 mt-auto pt-2">
                                <a :href="basePath + '/user/'" data-spa-route="user-list"
                                   class="btn btn-secondary text-nowrap flex-grow-1 d-inline-flex align-items-center justify-content-center fw-medium">
                                    Manage Users <i class="bi bi-arrow-right ms-1"></i>
                                </a>
                                <a :href="basePath + '/user/login-history'" data-spa-route="user-login-history"
                                   class="btn btn-outline-secondary text-nowrap flex-grow-1 d-inline-flex align-items-center justify-content-center fw-medium">
                                    Login History <i class="bi bi-arrow-right ms-1"></i>
                                </a>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="mb-4">
                    <div class="d-flex align-items-center gap-2 mb-3">
                        <h5 class="fw-bold mb-0">Cluster Status</h5>
                        <span class="badge bg-secondary-subtle text-secondary border border-secondary-subtle small fw-semibold" id="total-node-count">
                            {{ nodes.length }} Nodes
                        </span>
                    </div>

                    <template v-if="clusterMode === 'gateway' && groups.length > 0">
                        <template v-for="group in groups" :key="group.id">
                            <div class="mb-4" v-if="groupedNodes[group.id]">
                                <div class="d-flex align-items-center gap-2 mb-2">
                                    <div class="small text-muted text-uppercase fw-bold" style="font-size: 0.75rem; letter-spacing: 1px;">{{ group.title }}</div>
                                    <span class="badge bg-secondary-subtle text-secondary border border-secondary-subtle small" style="font-size: 0.65rem;">
                                        {{ groupedNodes[group.id].length }} Nodes
                                    </span>
                                </div>
                                <div class="row g-3">
                                    <div class="col-md-6 col-xxl-3" v-for="nodeItem in groupedNodes[group.id]" :key="nodeItem.id">
                                        <div :id="'node-card-' + nodeItem.id" class="card h-100 shadow-sm border-primary-subtle bg-body-tertiary">
                                            <div class="card-body p-3">
                                                <div class="d-flex align-items-center justify-content-between gap-2 mb-2">
                                                    <div class="d-flex align-items-center min-w-0 me-auto overflow-hidden">
                                                        <div class="status-indicator flex-shrink-0 me-2" :class="statusClass(nodeItem.id, nodeItem.status)"></div>
                                                        <span class="fw-bold text-truncate" :title="nodeItem.title">{{ nodeItem.title }}</span>
                                                    </div>
                                                    <span class="badge bg-secondary small font-monospace flex-shrink-0">{{ nodeItem.id }}</span>
                                                </div>
                                                <div class="d-flex flex-wrap justify-content-between gap-x-3 gap-y-1 small text-muted">
                                                    <div class="text-truncate">
                                                        <i class="bi bi-pc-display me-1"></i><span>{{ nodeItem.host }}</span>
                                                    </div>
                                                    <div class="text-nowrap">
                                                        <i class="bi bi-hdd-network me-1"></i>Port: <span>{{ nodeItem.port }}</span>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </template>
                    </template>

                    <template v-else>
                        <div class="row g-3">
                            <div class="col-md-6 col-xxl-3" v-for="nodeItem in nodes" :key="nodeItem.id">
                                <div :id="'node-card-' + nodeItem.id" class="card h-100 shadow-sm border-primary-subtle bg-body-tertiary">
                                    <div class="card-body p-3">
                                        <div class="d-flex align-items-center justify-content-between gap-2 mb-2">
                                            <div class="d-flex align-items-center min-w-0 me-auto overflow-hidden">
                                                <div class="status-indicator flex-shrink-0 me-2" :class="statusClass(nodeItem.id, nodeItem.status)"></div>
                                                <span class="fw-bold text-truncate" :title="nodeItem.title">{{ nodeItem.title }}</span>
                                            </div>
                                            <span class="badge bg-secondary small font-monospace flex-shrink-0">{{ nodeItem.id }}</span>
                                        </div>
                                        <div class="d-flex flex-wrap justify-content-between gap-x-3 gap-y-1 small text-muted">
                                            <div class="text-truncate">
                                                <i class="bi bi-pc-display me-1"></i><span>{{ nodeItem.host }}</span>
                                            </div>
                                            <div class="text-nowrap">
                                                <i class="bi bi-hdd-network me-1"></i>Port: <span>{{ nodeItem.port }}</span>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </template>

                    <!-- Empty State for Cluster if no nodes -->
                    <div class="p-4 border rounded bg-body-tertiary text-center text-muted small mt-2" v-if="nodes.length === 0">
                        No nodes detected in the cluster.
                    </div>
                </div>
            </div>
        `
    });

    app.mount(container);

    return {
        unmount() {
            app.unmount();
        }
    };
}
