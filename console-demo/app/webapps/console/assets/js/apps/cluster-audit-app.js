import { createApp, ref, reactive, computed, onMounted, onUnmounted } from 'vue';
import { PaginationNav } from '@console/components/PaginationNav.js';
import { readSsrInitialState, getClientTimeZone, formatTime } from '@console/utils/console-utils.js';

export const meta = {
    title: 'Build & Deployment Audit Trail',
    group: 'cluster-menu',
    groupLabel: 'Cluster',
    style: 'audit-page'
};

function formatErrorMessage(res) {
    if (!res) return 'Unknown error';
    if (typeof res.error === 'string') return res.error;
    if (typeof res.error === 'object' && res.error !== null) {
        if (res.error.message) return res.error.message;
        if (res.error.error) return res.error.error;
        return JSON.stringify(res.error);
    }
    return res.message || 'Unknown error';
}

function ansiToHtml(text) {
    if (!text) return '';

    let str = text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    let openSpans = 0;
    const ansiColorRegex = new RegExp('\\u001b\\[([0-9;]*)m', 'g');

    str = str.replace(ansiColorRegex, (match, codeStr) => {
        let tags = '';
        if (!codeStr || codeStr === '0' || codeStr === '') {
            if (openSpans > 0) {
                tags += '</span>'.repeat(openSpans);
                openSpans = 0;
            }
            return tags;
        }

        const styles = [];
        const codes = codeStr.split(';');
        for (const code of codes) {
            if (code === '0') {
                if (openSpans > 0) {
                    tags += '</span>'.repeat(openSpans);
                    openSpans = 0;
                }
            } else if (code === '1') styles.push('font-weight:bold');
            else if (code === '2') styles.push('opacity:0.8');
            else if (code === '3') styles.push('font-style:italic');
            else if (code === '4') styles.push('text-decoration:underline');
            else if (code === '30') styles.push('color:#6e7681');
            else if (code === '31') styles.push('color:#f85149');
            else if (code === '32') styles.push('color:#3fb950');
            else if (code === '33') styles.push('color:#d29922');
            else if (code === '34') styles.push('color:#58a6ff');
            else if (code === '35') styles.push('color:#bc8cff');
            else if (code === '36') styles.push('color:#39c5cf');
            else if (code === '37') styles.push('color:#e6edf3');
            else if (code === '90') styles.push('color:#8b949e');
            else if (code === '91') styles.push('color:#ff7b72');
            else if (code === '92') styles.push('color:#56d364');
            else if (code === '93') styles.push('color:#e3b341');
            else if (code === '94') styles.push('color:#79c0ff');
            else if (code === '95') styles.push('color:#d2a8ff');
            else if (code === '96') styles.push('color:#56d4dd');
            else if (code === '97') styles.push('color:#ffffff');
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

    str = str.replace(new RegExp('\\u001b\\[[0-9;?]*[a-zA-Z]', 'g'), '');
    return str;
}

export function mount(container, routeContext = {}) {
    const basePath = routeContext.basePath || '';

    const app = createApp({
        components: {
            PaginationNav
        },
        setup() {
            const loading = ref(true);
            const loadError = ref('');
            const canViewAudit = ref(false);
            const layout = ref('popup');

            const nodes = ref([]);
            const historyList = ref([]);
            const pageInfo = ref({ number: 1, size: 15, totalElements: 0, totalPages: 0 });

            const filters = reactive({
                nodeId: '',
                status: '',
                startDate: '',
                endDate: '',
                q: ''
            });

            const showOfflineNodeOption = computed(() => {
                if (!filters.nodeId) return false;
                return !nodes.value.some(n => n.id === filters.nodeId);
            });

            // Detail Modal
            const detailModalEl = ref(null);
            let detailModal = null;
            const detailData = ref(null);

            // Log Modal
            const logModalEl = ref(null);
            let logModal = null;
            const logHistoryId = ref(null);
            const logLoading = ref(false);
            const logError = ref('');
            const logLines = ref([]);
            const showLineNumbers = ref(true);
            const wordWrap = ref(true);

            function applyState(data) {
                layout.value = data.layout || 'popup';
                canViewAudit.value = Boolean(data.permissions && data.permissions.canViewAudit);
                nodes.value = Array.isArray(data.nodes) ? data.nodes : [];
                historyList.value = Array.isArray(data.historyList) ? data.historyList : [];
                pageInfo.value = data.pageInfo || { number: 1, size: 15, totalElements: 0, totalPages: 0 };
                filters.nodeId = data.targetNodeId || '';
                filters.status = data.status || '';
                filters.q = data.searchKeyword || '';
                filters.startDate = (data.dateRange && data.dateRange.startDate) ? data.dateRange.startDate : '';
                filters.endDate = (data.dateRange && data.dateRange.endDate) ? data.dateRange.endDate : '';
            }

            async function loadInitialData() {
                loading.value = true;
                loadError.value = '';
                try {
                    const ssrState = readSsrInitialState();
                    if (ssrState && ssrState.permissions) {
                        applyState(ssrState);
                    } else {
                        const res = await fetch(`${basePath}/cluster/build/audit/init${window.location.search}`);
                        const json = await res.json();
                        if (json && json.success && json.data) {
                            applyState(json.data);
                        } else {
                            loadError.value = formatErrorMessage(json);
                        }
                    }
                } catch (err) {
                    console.error('Failed to load audit trail:', err);
                    loadError.value = 'Error occurred while loading audit trail.';
                } finally {
                    loading.value = false;
                }
            }

            function buildSearchParams(pageNum) {
                const params = new URLSearchParams();
                if (filters.nodeId) params.set('nodeId', filters.nodeId);
                if (filters.status) params.set('status', filters.status);
                if (filters.startDate) params.set('startDate', filters.startDate);
                if (filters.endDate) params.set('endDate', filters.endDate);
                if (filters.q) params.set('q', filters.q);
                params.set('timeZone', getClientTimeZone());
                if (pageNum && pageNum > 1) params.set('page', String(pageNum));
                if (layout.value === 'popup') {
                    const currentParams = new URLSearchParams(window.location.search);
                    if (currentParams.has('layout')) {
                        params.set('layout', currentParams.get('layout'));
                    }
                } else {
                    params.set('layout', layout.value);
                }
                return params;
            }

            async function fetchAuditList(pageNum = 1) {
                try {
                    const params = buildSearchParams(pageNum);
                    if (pageNum) params.set('page', String(pageNum));

                    const res = await fetch(`${basePath}/cluster/build/audit/list?${params.toString()}`);
                    const json = await res.json();
                    if (json && json.success && json.data) {
                        historyList.value = Array.isArray(json.data.list) ? json.data.list : [];
                        if (json.data.pageInfo) {
                            pageInfo.value = json.data.pageInfo;
                        } else {
                            const total = json.data.total ?? historyList.value.length;
                            const size = json.data.size ?? 15;
                            const number = json.data.page ?? pageNum;
                            pageInfo.value = {
                                number,
                                size,
                                totalElements: total,
                                totalPages: size > 0 ? Math.ceil(total / size) : 0
                            };
                        }
                        const urlParams = buildSearchParams(pageInfo.value.number);
                        const qs = urlParams.toString();
                        window.history.replaceState({}, '', `${window.location.pathname}${qs ? '?' + qs : ''}`);
                    } else {
                        alert('Failed to load audit records: ' + formatErrorMessage(json));
                    }
                } catch (err) {
                    alert('Failed to communicate with server: ' + (err.message || err));
                }
            }

            function setPeriodPreset(preset) {
                const today = new Date();
                const formatDate = (d) => {
                    const year = d.getFullYear();
                    const month = String(d.getMonth() + 1).padStart(2, '0');
                    const day = String(d.getDate()).padStart(2, '0');
                    return `${year}-${month}-${day}`;
                };
                filters.endDate = formatDate(today);
                if (preset === 'today') {
                    filters.startDate = formatDate(today);
                } else if (preset === '7d') {
                    const d = new Date();
                    d.setDate(d.getDate() - 7);
                    filters.startDate = formatDate(d);
                } else if (preset === '30d') {
                    const d = new Date();
                    d.setDate(d.getDate() - 30);
                    filters.startDate = formatDate(d);
                }
                fetchAuditList(1);
            }

            function resetFilters() {
                filters.nodeId = '';
                filters.status = '';
                filters.startDate = '';
                filters.endDate = '';
                filters.q = '';
                fetchAuditList(1);
            }

            function exportCsv() {
                const params = buildSearchParams();
                window.location.href = `${basePath}/cluster/build/audit/export?${params.toString()}`;
            }

            function printReport() {
                window.print();
            }

            function openBuildConsole(executionId, nodeId) {
                let url = `${basePath}/cluster/build/`;
                const params = [];
                if (executionId) params.push('executionId=' + encodeURIComponent(executionId));
                if (nodeId) params.push('nodeId=' + encodeURIComponent(nodeId));
                if (params.length > 0) {
                    url += '?' + params.join('&');
                }

                if (window.opener && !window.opener.closed) {
                    try {
                        window.opener.location.href = url;
                        window.opener.focus();
                        return;
                    } catch (e) {
                        console.warn('Failed to navigate opener window:', e);
                    }
                }
                if (typeof window.isPwaOrMobile === 'function' && window.isPwaOrMobile()) {
                    window.location.href = url;
                    return;
                }
                window.open(url, '_blank');
            }

            function ensureDetailModal() {
                if (!detailModal && detailModalEl.value && window.bootstrap) {
                    detailModal = new window.bootstrap.Modal(detailModalEl.value);
                }
                return detailModal;
            }

            function ensureLogModal() {
                if (!logModal && logModalEl.value && window.bootstrap) {
                    logModal = new window.bootstrap.Modal(logModalEl.value);
                }
                return logModal;
            }

            async function viewDetail(historyId) {
                try {
                    const res = await fetch(`${basePath}/cluster/build/audit/detail/${historyId}`);
                    const json = await res.json();
                    if (json && json.success && json.data) {
                        const h = json.data.history;
                        const verified = json.data.integrityVerified;
                        const integrityStatus = json.data.integrityStatus
                            || (verified ? 'VERIFIED' : (h.status === 'RUNNING' || h.status === 'PENDING' || !h.integrityHash ? 'PENDING' : 'FAILED'));
                        detailData.value = { history: h, integrityStatus };
                        const modal = ensureDetailModal();
                        if (modal) modal.show();
                    } else {
                        alert('Failed to load audit detail: ' + formatErrorMessage(json));
                    }
                } catch (err) {
                    alert('Failed to communicate with server: ' + (err.message || err));
                }
            }

            async function viewLogs(historyId) {
                logHistoryId.value = historyId;
                logLoading.value = true;
                logError.value = '';
                logLines.value = [];

                const modal = ensureLogModal();
                if (modal) modal.show();

                try {
                    const res = await fetch(`${basePath}/cluster/build/audit/log/${historyId}`);
                    const json = await res.json();
                    if (json && json.success) {
                        const rawLogs = json.data || 'No console log output recorded.';
                        const lines = rawLogs.split('\n');
                        logLines.value = lines.map((line, idx) => {
                            const clean = line.replace(new RegExp('\\u001b\\[[0-9;?]*[a-zA-Z]', 'g'), '');
                            let lineClass = 'terminal-line';
                            if (clean.includes('[BUILD STARTED]') || clean.includes('[BUILD CANCELLED]') || clean.includes('[DAEMON LOG]')) {
                                lineClass += ' text-info';
                            } else if (clean.includes('[SUCCESS]') || clean.includes('BUILD SUCCESS') || clean.includes('[BUILD SUCCESS]')) {
                                lineClass += ' text-success fw-bold';
                            } else if (clean.includes('[ERROR]') || clean.includes('BUILD FAILURE') || clean.includes('[BUILD FAILED]') || clean.includes('[FAILED]') || clean.includes('[BUILD ERROR]')) {
                                lineClass += ' text-danger fw-bold';
                            } else if (clean.includes('[WARN]') || clean.includes('[WARNING]') || clean.includes('[BUILD LOCK]') || clean.includes('[BUILD TIMEOUT]')) {
                                lineClass += ' text-warning';
                            }
                            return {
                                num: idx + 1,
                                lineClass,
                                html: ansiToHtml(line)
                            };
                        });
                    } else {
                        logError.value = 'Failed to load logs: ' + formatErrorMessage(json);
                    }
                } catch (err) {
                    logError.value = 'Network error loading logs: ' + (err.message || err);
                } finally {
                    logLoading.value = false;
                }
            }

            function saveLineNumbersPref() {
                try {
                    localStorage.setItem('buildConsole_showLineNumbers', showLineNumbers.value ? 'true' : 'false');
                } catch {
                    // ignore
                }
            }

            function saveWordWrapPref() {
                try {
                    localStorage.setItem('buildConsole_wordWrap', wordWrap.value ? 'true' : 'false');
                } catch {
                    // ignore
                }
            }

            function shortHash(hash) {
                if (!hash) return 'HEAD';
                return hash.length > 7 ? hash.substring(0, 7) : hash;
            }

            function statusBadgeClass(status) {
                if (status === 'SUCCESS') return 'bg-success';
                if (status === 'FAILED') return 'bg-danger';
                if (status === 'RUNNING') return 'bg-primary';
                return 'bg-warning';
            }

            onMounted(() => {
                try {
                    const savedShow = localStorage.getItem('buildConsole_showLineNumbers');
                    if (savedShow !== null) showLineNumbers.value = (savedShow === 'true');
                    const savedWrap = localStorage.getItem('buildConsole_wordWrap');
                    if (savedWrap !== null) wordWrap.value = (savedWrap === 'true');
                } catch {
                    // ignore
                }
                loadInitialData();
            });

            onUnmounted(() => {
                if (detailModal && typeof detailModal.dispose === 'function') {
                    detailModal.dispose();
                    detailModal = null;
                }
                if (logModal && typeof logModal.dispose === 'function') {
                    logModal.dispose();
                    logModal = null;
                }
            });

            return {
                basePath,
                loading,
                loadError,
                canViewAudit,
                layout,
                nodes,
                historyList,
                pageInfo,
                filters,
                showOfflineNodeOption,
                detailModalEl,
                detailData,
                logModalEl,
                logHistoryId,
                logLoading,
                logError,
                logLines,
                showLineNumbers,
                wordWrap,
                fetchAuditList,
                setPeriodPreset,
                resetFilters,
                exportCsv,
                printReport,
                openBuildConsole,
                viewDetail,
                viewLogs,
                saveLineNumbersPref,
                saveWordWrapPref,
                shortHash,
                statusBadgeClass,
                formatTime: (val, smart = false) => formatTime(val, smart ? 'relative' : 'full')
            };
        },
        template: `
            <div v-if="loading" class="d-flex justify-content-center align-items-center p-5 text-muted">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div> Loading Audit Trail...
            </div>
            <div v-else-if="loadError" class="alert alert-danger m-3">
                <i class="bi bi-exclamation-triangle me-2"></i>{{ loadError }}
            </div>
            <div v-else-if="!canViewAudit" class="alert alert-danger my-4">
                <h4 class="alert-heading"><i class="bi bi-exclamation-triangle-fill"></i> Access Denied</h4>
                <p class="mb-0">You do not have permission to access this page.</p>
            </div>
            <div v-else>
                <div class="d-flex flex-column flex-lg-row justify-content-between align-items-lg-start gap-3 mb-3">
                    <div>
                        <h3 v-if="layout !== 'popup'" class="fw-bold mb-1">Build &amp; Deployment Audit Trail</h3>
                        <p class="text-muted mb-0 small">Immutable compliance execution logs, Git commit track records, and SHA-256 integrity proofs</p>
                    </div>
                    <div class="d-flex flex-wrap justify-content-end align-items-center gap-2">
                        <button v-if="layout !== 'popup'" type="button" class="btn btn-sm btn-outline-primary" @click="openBuildConsole('', '')">
                            <i class="bi bi-play-circle"></i> Go to Build Console
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-secondary" @click="printReport">
                            <i class="bi bi-printer"></i> Print Report
                        </button>
                        <button type="button" class="btn btn-sm btn-success" @click="exportCsv">
                            <i class="bi bi-file-earmark-spreadsheet"></i> Export CSV Report
                        </button>
                    </div>
                </div>

                <!-- Filter Panel -->
                <div class="card filter-panel">
                    <form @submit.prevent="fetchAuditList(1)" class="row g-2 align-items-end">
                        <div class="col-xl-2 col-md-3 col-sm-6">
                            <label class="form-label small text-muted mb-1">Target Node</label>
                            <select v-model="filters.nodeId" class="form-select form-select-sm">
                                <option value="">All Nodes</option>
                                <option v-for="n in nodes" :key="n.id" :value="n.id">{{ n.title }} ({{ n.id }})</option>
                                <option v-if="showOfflineNodeOption" :value="filters.nodeId">{{ filters.nodeId }} (Offline / History)</option>
                            </select>
                        </div>
                        <div class="col-xl-2 col-md-3 col-sm-6">
                            <label class="form-label small text-muted mb-1">Status</label>
                            <select v-model="filters.status" class="form-select form-select-sm">
                                <option value="">All Statuses</option>
                                <option value="SUCCESS">SUCCESS</option>
                                <option value="FAILED">FAILED</option>
                                <option value="RUNNING">RUNNING</option>
                                <option value="CANCELLED">CANCELLED</option>
                            </select>
                        </div>
                        <div class="col-xl-3 col-md-6 col-sm-12">
                            <div class="d-flex justify-content-between align-items-center mb-1">
                                <label class="form-label small text-muted mb-0">Build Period</label>
                                <div class="btn-group btn-group-xs" role="group" aria-label="Quick Period">
                                    <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1" @click="setPeriodPreset('today')">Today</button>
                                    <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1" @click="setPeriodPreset('7d')">7D</button>
                                    <button type="button" class="btn btn-xs btn-outline-secondary py-0 px-1" @click="setPeriodPreset('30d')">30D</button>
                                </div>
                            </div>
                            <div class="input-group input-group-sm">
                                <input type="date" v-model="filters.startDate" @change="fetchAuditList(1)" class="form-control" title="Start Date">
                                <span class="input-group-text bg-body-tertiary text-muted">~</span>
                                <input type="date" v-model="filters.endDate" @change="fetchAuditList(1)" class="form-control" title="End Date">
                            </div>
                        </div>
                        <div class="col-xl-4 col-md-9 col-sm-8">
                            <label class="form-label small text-muted mb-1">Keyword Search</label>
                            <div class="input-group input-group-sm">
                                <input type="text" v-model="filters.q" class="form-control" placeholder="Search execution ID, script, commit, requester...">
                                <button class="btn btn-primary" type="submit"><i class="bi bi-search"></i> Search</button>
                            </div>
                        </div>
                        <div class="col-xl-1 col-md-3 col-sm-4 text-end">
                            <button type="button" class="btn btn-sm btn-outline-secondary w-100" @click="resetFilters">Reset</button>
                        </div>
                    </form>
                </div>

                <!-- Audit Table Card -->
                <div class="card shadow-sm overflow-hidden">
                    <div class="table-responsive">
                        <table class="table table-hover table-audit mb-0 text-nowrap">
                            <thead>
                                <tr>
                                    <th class="ps-3">ID</th>
                                    <th>Execution ID</th>
                                    <th>Target Node</th>
                                    <th>Script Name</th>
                                    <th>Requester</th>
                                    <th>Status</th>
                                    <th>Git Changes</th>
                                    <th>Started At</th>
                                    <th>Duration</th>
                                    <th>Integrity</th>
                                    <th class="text-end pe-3 d-print-none">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                <tr v-if="historyList.length === 0">
                                    <td colspan="11" class="text-center py-4 text-muted">
                                        <i class="bi bi-inbox fs-3 d-block mb-1"></i>
                                        No build &amp; deployment audit history records found.
                                    </td>
                                </tr>
                                <tr v-for="item in historyList" :key="item.historyId">
                                    <td class="text-muted ps-3">{{ item.historyId }}</td>
                                    <td>
                                        <a href="javascript:void(0)"
                                           @click="openBuildConsole(item.executionId, item.targetNodeId)"
                                           class="hash-code text-primary fw-bold"
                                           title="Open in Build Console">{{ item.executionId }}</a>
                                    </td>
                                    <td>
                                        <span class="badge bg-secondary-subtle text-body">{{ item.targetNodeId }}</span>
                                    </td>
                                    <td>{{ item.scriptName }}</td>
                                    <td>{{ item.requester }}</td>
                                    <td>
                                        <span class="badge status-pill small" :class="statusBadgeClass(item.status)">{{ item.status }}</span>
                                    </td>
                                    <td>
                                        <div v-if="item.gitCommitBefore || item.gitCommitAfter">
                                            <span class="hash-code text-muted">{{ shortHash(item.gitCommitBefore) }}</span>
                                            <i class="bi bi-arrow-right text-muted small mx-1"></i>
                                            <span class="hash-code text-success fw-bold">{{ shortHash(item.gitCommitAfter) }}</span>
                                            <div v-if="item.gitBranch" class="small text-muted">({{ item.gitBranch }})</div>
                                        </div>
                                        <span v-else class="text-muted small">-</span>
                                    </td>
                                    <td class="small">{{ formatTime(item.startedAt, true) }}</td>
                                    <td class="small">{{ item.durationMs != null ? (item.durationMs / 1000.0) + 's' : '-' }}</td>
                                    <td>
                                        <span v-if="item.integrityHash" class="badge bg-success-subtle text-success" title="SHA-256 Verified">
                                            <i class="bi bi-shield-check"></i> SHA-256
                                        </span>
                                        <span v-else class="badge bg-secondary-subtle text-muted">Pending</span>
                                    </td>
                                    <td class="text-end pe-2 d-print-none">
                                        <button type="button"
                                                class="btn btn-xs btn-outline-success d-none d-xxl-inline-block me-1"
                                                @click="openBuildConsole(item.executionId, item.targetNodeId)"
                                                title="Open in Build Console">
                                            <i class="bi bi-play-circle"></i> Console
                                        </button>
                                        <button type="button" class="btn btn-xs btn-outline-primary me-1" @click="viewDetail(item.historyId)" title="View Audit Details">
                                            <i class="bi bi-eye"></i> Detail
                                        </button>
                                        <button type="button" class="btn btn-xs btn-outline-secondary" @click="viewLogs(item.historyId)" title="View Console Logs">
                                            <i class="bi bi-terminal"></i> Logs
                                        </button>
                                    </td>
                                </tr>
                            </tbody>
                        </table>
                    </div>
                </div>

                <!-- Pagination -->
                <PaginationNav :page-info="pageInfo" @page-change="fetchAuditList" />

                <!-- Detail Modal -->
                <div class="modal fade" ref="detailModalEl" id="detailModal" tabindex="-1" aria-hidden="true">
                    <div class="modal-dialog modal-lg">
                        <div class="modal-content">
                            <div class="modal-header">
                                <h5 class="modal-title fw-bold"><i class="bi bi-shield-check text-primary me-2"></i>Audit Verification Report</h5>
                                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                            </div>
                            <div class="modal-body" v-if="detailData">
                                <div class="alert d-flex flex-wrap justify-content-between align-items-center mb-3"
                                     :class="detailData.integrityStatus === 'VERIFIED' ? 'alert-success' : (detailData.integrityStatus === 'PENDING' ? 'alert-warning' : 'alert-danger')">
                                    <div>
                                        <strong>Integrity Check:</strong>
                                        <span v-if="detailData.integrityStatus === 'VERIFIED'" class="badge bg-success ms-1">
                                            <i class="bi bi-check-circle-fill"></i> Cryptographically Valid &amp; Untampered
                                        </span>
                                        <span v-else-if="detailData.integrityStatus === 'PENDING'" class="badge bg-warning text-dark ms-1">
                                            <i class="bi bi-hourglass-split"></i> Pending (Execution in progress)
                                        </span>
                                        <span v-else class="badge bg-danger ms-1">
                                            <i class="bi bi-exclamation-triangle-fill"></i> Integrity Verification Failed!
                                        </span>
                                    </div>
                                    <div class="small text-muted">Algorithm: SHA-256</div>
                                </div>
                                <div class="card shadow-sm table-responsive">
                                    <table class="table table-sm small mb-0 text-nowrap">
                                        <tbody>
                                            <tr>
                                                <th class="bg-body-tertiary text-body-secondary" style="width: 25%;">Execution ID</th>
                                                <td>
                                                    <a href="javascript:void(0)" @click="openBuildConsole(detailData.history.executionId, detailData.history.targetNodeId)"
                                                       class="hash-code text-primary fw-bold text-decoration-none" title="Open in Build Console">
                                                        <code>{{ detailData.history.executionId }}</code> <i class="bi bi-box-arrow-up-right small ms-1"></i>
                                                    </a>
                                                </td>
                                            </tr>
                                            <tr><th class="bg-body-tertiary text-body-secondary">Target Node</th><td><strong>{{ detailData.history.targetNodeId }}</strong></td></tr>
                                            <tr><th class="bg-body-tertiary text-body-secondary">Script Executed</th><td>{{ detailData.history.scriptName }}</td></tr>
                                            <tr><th class="bg-body-tertiary text-body-secondary">Requester</th><td>{{ detailData.history.requester }}</td></tr>
                                            <tr>
                                                <th class="bg-body-tertiary text-body-secondary">Execution Status</th>
                                                <td>
                                                    <span class="badge me-1" :class="statusBadgeClass(detailData.history.status)">{{ detailData.history.status }}</span>
                                                    (Exit Code: {{ detailData.history.exitCode !== null && detailData.history.exitCode !== undefined ? detailData.history.exitCode : '-' }})
                                                </td>
                                            </tr>
                                            <tr><th class="bg-body-tertiary text-body-secondary">Started At</th><td>{{ formatTime(detailData.history.startedAt) }}</td></tr>
                                            <tr><th class="bg-body-tertiary text-body-secondary">Finished At</th><td>{{ formatTime(detailData.history.finishedAt) }}</td></tr>
                                            <tr><th class="bg-body-tertiary text-body-secondary">Duration</th><td>{{ detailData.history.durationMs ? (detailData.history.durationMs / 1000).toFixed(2) + ' seconds' : '-' }}</td></tr>
                                            <tr><th class="bg-body-tertiary text-body-secondary">Git Branch</th><td>{{ detailData.history.gitBranch || '-' }}</td></tr>
                                            <tr><th class="bg-body-tertiary text-body-secondary">Git Commit Before</th><td><code>{{ detailData.history.gitCommitBefore || '-' }}</code></td></tr>
                                            <tr><th class="bg-body-tertiary text-body-secondary">Git Commit After</th><td><code>{{ detailData.history.gitCommitAfter || '-' }}</code></td></tr>
                                            <tr><th class="bg-body-tertiary text-body-secondary">Git Commit Message</th><td>{{ detailData.history.gitCommitMsg || '-' }}</td></tr>
                                            <tr><th class="bg-body-tertiary text-body-secondary">SHA-256 Digest</th><td><small class="text-break font-monospace">{{ detailData.history.integrityHash || '(Generated upon execution completion)' }}</small></td></tr>
                                            <tr v-if="detailData.history.errorSummary">
                                                <th class="bg-body-tertiary text-danger">Error Summary</th>
                                                <td class="text-danger">{{ detailData.history.errorSummary }}</td>
                                            </tr>
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                            <div class="modal-footer">
                                <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Close</button>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Log Viewer Modal -->
                <div class="modal fade" ref="logModalEl" id="logModal" tabindex="-1" aria-hidden="true">
                    <div class="modal-dialog modal-xl modal-dialog-scrollable">
                        <div class="modal-content">
                            <div class="modal-header bg-dark text-white">
                                <h5 class="modal-title fw-bold"><i class="bi bi-terminal me-2"></i>Console Output Stream</h5>
                                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close"></button>
                            </div>
                            <div class="modal-body terminal-modal-body"
                                 :class="{ 'hide-line-numbers': !showLineNumbers, 'no-wrap': !wordWrap }"
                                 style="min-height: 300px;">
                                <div v-if="logLoading" class="text-secondary">Fetching decompressed console stream from database...</div>
                                <div v-else-if="logError" class="text-danger">{{ logError }}</div>
                                <template v-else-if="logLines.length > 0">
                                    <div v-for="line in logLines" :key="line.num" :class="line.lineClass">
                                        <span class="line-number">{{ line.num }}</span>
                                        <span class="line-content" v-html="line.html"></span>
                                    </div>
                                </template>
                                <div v-else class="text-secondary">No console log output recorded.</div>
                            </div>
                            <div class="modal-footer d-flex justify-content-between align-items-center">
                                <div class="d-flex align-items-center gap-3">
                                    <div class="form-check form-switch m-0 px-2 small d-flex align-items-center gap-1">
                                        <input class="form-check-input ms-0 me-1" type="checkbox" id="show-modal-line-numbers"
                                               v-model="showLineNumbers" @change="saveLineNumbersPref" title="Toggle Line Numbers">
                                        <label class="form-check-label text-body-secondary small" for="show-modal-line-numbers">Line Nos</label>
                                    </div>
                                    <div class="form-check form-switch m-0 px-2 small d-flex align-items-center gap-1">
                                        <input class="form-check-input ms-0 me-1" type="checkbox" id="toggle-modal-word-wrap"
                                               v-model="wordWrap" @change="saveWordWrapPref" title="Toggle Word Wrap">
                                        <label class="form-check-label text-body-secondary small" for="toggle-modal-word-wrap">Word Wrap</label>
                                    </div>
                                </div>
                                <div class="d-flex align-items-center ms-auto gap-2">
                                    <a class="btn btn-sm btn-outline-primary"
                                       :href="logHistoryId ? (basePath + '/cluster/build/audit/download-log/' + logHistoryId) : 'javascript:void(0)'"
                                       download>
                                        <i class="bi bi-download"></i> Download Full Log
                                    </a>
                                    <button type="button" class="btn btn-secondary btn-sm" data-bs-dismiss="modal">Close</button>
                                </div>
                            </div>
                        </div>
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
