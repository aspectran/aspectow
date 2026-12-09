import { createApp, ref, onMounted } from 'vue';
import { PaginationNav } from '@console/components/PaginationNav.js';
import { readSsrInitialState, getCookie, setCookie, calcAutoPageSize, getClientTimeZone, formatTime, maskIpForDemo } from '@console/utils/console-utils.js';

export const meta = {
    title: 'Login History',
    group: 'accounts-menu',
    groupLabel: 'Accounts',
    style: 'login-history-page'
};

export function mount(container, routeContext = {}) {
    const basePath = routeContext.basePath || '';

    const app = createApp({
        components: {
            PaginationNav
        },
        setup() {
            const loading = ref(true);
            const loadError = ref('');

            const historyList = ref([]);
            const pageInfo = ref({ number: 1, size: 10, totalElements: 0, totalPages: 0 });
            const username = ref('');
            const searchKeyword = ref('');
            const startDate = ref('');
            const endDate = ref('');
            const pageSizeMode = ref('auto');
            const isDemo = ref(false);

            function applyState(data) {
                historyList.value = Array.isArray(data.historyList) ? data.historyList : [];
                pageInfo.value = data.pageInfo || { number: 1, size: 10, totalElements: 0, totalPages: 0 };
                username.value = data.username || '';
                searchKeyword.value = data.searchKeyword || '';
                startDate.value = (data.dateRange && data.dateRange.startDate) ? data.dateRange.startDate : '';
                endDate.value = (data.dateRange && data.dateRange.endDate) ? data.dateRange.endDate : '';
                isDemo.value = Boolean(data.permissions && data.permissions.isDemo);
            }

            function syncPageSizePreference() {
                const mode = getCookie('login_history_page_size_mode');
                const savedSize = getCookie('login_history_page_size');
                if (mode === 'auto' || !savedSize) {
                    pageSizeMode.value = 'auto';
                    const autoSize = calcAutoPageSize();
                    setCookie('login_history_page_size', String(autoSize));
                    setCookie('login_history_page_size_mode', 'auto');
                } else {
                    pageSizeMode.value = savedSize;
                }
            }

            async function loadInitialData() {
                loading.value = true;
                loadError.value = '';
                try {
                    const ssrState = readSsrInitialState();
                    if (ssrState && ssrState.permissions) {
                        applyState(ssrState);
                    } else {
                        const res = await fetch(`${basePath}/user/login-history/init${window.location.search}`);
                        const json = await res.json();
                        if (json && json.success && json.data) {
                            applyState(json.data);
                        } else {
                            loadError.value = (json && json.error && json.error.message)
                                ? json.error.message : 'Failed to load login history.';
                        }
                    }
                    syncPageSizePreference();
                } catch (err) {
                    console.error('Failed to load login history:', err);
                    loadError.value = 'Error occurred while loading login history.';
                } finally {
                    loading.value = false;
                }
            }

            async function fetchPage(pageNum = 1) {
                try {
                    const params = new URLSearchParams();
                    if (username.value) params.set('username', username.value);
                    const q = searchKeyword.value.trim();
                    if (q) params.set('searchKeyword', q);
                    if (startDate.value) params.set('startDate', startDate.value);
                    if (endDate.value) params.set('endDate', endDate.value);
                    params.set('timeZone', getClientTimeZone());
                    params.set('page', String(pageNum));

                    const res = await fetch(`${basePath}/user/login-history/init?${params.toString()}`);
                    const json = await res.json();
                    if (json && json.success && json.data) {
                        applyState(json.data);
                        const urlParams = new URLSearchParams();
                        if (username.value) urlParams.set('username', username.value);
                        if (q) urlParams.set('searchKeyword', q);
                        if (startDate.value) urlParams.set('startDate', startDate.value);
                        if (endDate.value) urlParams.set('endDate', endDate.value);
                        if (pageNum > 1) urlParams.set('page', String(pageNum));
                        const qs = urlParams.toString();
                        window.history.replaceState({}, '', `${window.location.pathname}${qs ? '?' + qs : ''}`);
                    } else {
                        alert('Failed to load login history: ' + (json?.error?.message || 'Unknown error'));
                    }
                } catch {
                    alert('System error occurred while loading login history.');
                }
            }

            function performSearch() {
                fetchPage(1);
            }

            function clearSearch() {
                searchKeyword.value = '';
                fetchPage(1);
            }

            function clearDateRange() {
                startDate.value = '';
                endDate.value = '';
                fetchPage(1);
            }

            function setPeriodPreset(preset) {
                const today = new Date();
                const formatDate = (d) => {
                    const year = d.getFullYear();
                    const month = String(d.getMonth() + 1).padStart(2, '0');
                    const day = String(d.getDate()).padStart(2, '0');
                    return `${year}-${month}-${day}`;
                };
                endDate.value = formatDate(today);
                if (preset === 'today') {
                    startDate.value = formatDate(today);
                } else if (preset === '7d') {
                    const d = new Date();
                    d.setDate(d.getDate() - 7);
                    startDate.value = formatDate(d);
                } else if (preset === '30d') {
                    const d = new Date();
                    d.setDate(d.getDate() - 30);
                    startDate.value = formatDate(d);
                }
                fetchPage(1);
            }

            function filterByUsername(target) {
                username.value = target || '';
                fetchPage(1);
            }

            function onPageSizeChange() {
                if (pageSizeMode.value === 'auto') {
                    const autoSize = calcAutoPageSize();
                    setCookie('login_history_page_size', String(autoSize));
                    setCookie('login_history_page_size_mode', 'auto');
                } else {
                    setCookie('login_history_page_size', String(pageSizeMode.value));
                    setCookie('login_history_page_size_mode', 'manual');
                }
                fetchPage(1);
            }

            function flagUrl(code) {
                return `https://cdn.jsdelivr.net/gh/aspectran/aspectran-assets@main/assets/countries/flags/${String(code).toLowerCase()}.png`;
            }

            onMounted(() => {
                loadInitialData();
            });

            return {
                loading,
                loadError,
                historyList,
                pageInfo,
                username,
                searchKeyword,
                startDate,
                endDate,
                pageSizeMode,
                isDemo,
                fetchPage,
                performSearch,
                clearSearch,
                clearDateRange,
                setPeriodPreset,
                filterByUsername,
                onPageSizeChange,
                maskIp: maskIpForDemo,
                formatTime: (val) => formatTime(val, 'relative'),
                flagUrl
            };
        },
        template: `
            <div v-if="loading" class="d-flex justify-content-center align-items-center p-5 text-muted">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div> Loading Login History...
            </div>
            <div v-else-if="loadError" class="alert alert-danger m-3">
                <i class="bi bi-exclamation-triangle me-2"></i>{{ loadError }}
            </div>
            <div v-else>
                <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-3 mb-3">
                    <div>
                        <h3 class="fw-bold mb-0 text-nowrap">
                            <i class="bi bi-clock-history me-2"></i>
                            <span v-if="username">Login History for '{{ username }}'</span>
                            <span v-else>All Login History</span>
                        </h3>
                    </div>
                    <div class="d-flex flex-wrap justify-content-end align-items-center gap-2">
                        <span class="badge bg-secondary-subtle text-secondary border border-secondary-subtle fw-semibold text-nowrap me-1" id="total-history-count">
                            {{ (pageInfo ? pageInfo.totalElements : historyList.length) + ' Records' }}
                        </span>
                        <div class="btn-group btn-group-sm" role="group" aria-label="Quick Period">
                            <button type="button" class="btn btn-outline-secondary" @click="setPeriodPreset('today')">Today</button>
                            <button type="button" class="btn btn-outline-secondary" @click="setPeriodPreset('7d')">7D</button>
                            <button type="button" class="btn btn-outline-secondary" @click="setPeriodPreset('30d')">30D</button>
                        </div>
                        <div class="input-group input-group-sm" style="width: 250px;">
                            <input type="date" v-model="startDate" @change="performSearch" class="form-control" title="Start Date">
                            <span class="input-group-text bg-body-tertiary text-muted">~</span>
                            <input type="date" v-model="endDate" @change="performSearch" class="form-control" title="End Date">
                            <button v-if="startDate || endDate" class="btn btn-outline-secondary" type="button" @click="clearDateRange" title="Clear date range">
                                <i class="bi bi-x"></i>
                            </button>
                        </div>
                        <div class="input-group input-group-sm" style="width: 180px;">
                            <span class="input-group-text cursor-pointer" @click="performSearch"><i class="bi bi-search"></i></span>
                            <input type="text" v-model="searchKeyword" @keydown.enter.prevent="performSearch" class="form-control" placeholder="Search...">
                            <button v-if="searchKeyword" class="btn btn-outline-secondary" type="button" @click="clearSearch" title="Clear search">
                                <i class="bi bi-x"></i>
                            </button>
                        </div>
                        <select class="form-select form-select-sm w-auto" v-model="pageSizeMode" @change="onPageSizeChange">
                            <option value="auto">Auto</option>
                            <option value="10">10 / page</option>
                            <option value="20">20 / page</option>
                            <option value="30">30 / page</option>
                            <option value="50">50 / page</option>
                            <option value="100">100 / page</option>
                        </select>
                        <div v-if="username">
                            <button type="button" class="btn btn-outline-secondary btn-sm text-nowrap" @click="filterByUsername('')">Show All</button>
                        </div>
                    </div>
                </div>

                <div class="card shadow-sm overflow-hidden">
                    <div class="card-body p-0">
                        <div class="table-responsive">
                            <table class="table table-hover table-striped text-nowrap align-middle mb-0">
                                <thead>
                                <tr>
                                    <th class="ps-3 text-muted small text-uppercase" style="width: 60px;">ID</th>
                                    <th class="text-muted small text-uppercase" style="width: 150px;">Username</th>
                                    <th class="text-muted small text-uppercase" style="width: 200px;">IP Address</th>
                                    <th class="text-muted small text-uppercase" style="width: 90px;">Country</th>
                                    <th class="text-muted small text-uppercase" style="width: 90px;">Status</th>
                                    <th class="text-muted small text-uppercase" style="width: 110px;">Auto Login</th>
                                    <th class="text-muted small text-uppercase" style="width: 180px;">Time</th>
                                    <th class="pe-3 text-muted small text-uppercase" style="min-width: 1000px;">User Agent</th>
                                </tr>
                                </thead>
                                <tbody>
                                <tr v-for="history in historyList" :key="history.historyId">
                                    <td class="ps-3">{{ history.historyId }}</td>
                                    <td>
                                        <a href="javascript:void(0)" @click="filterByUsername(history.username)" class="text-decoration-none fw-bold">
                                            {{ history.username }}
                                        </a>
                                    </td>
                                    <td>{{ maskIp(history.ipAddress, isDemo) }}</td>
                                    <td>
                                        <span v-if="history.countryCode">
                                            <img :src="flagUrl(history.countryCode)"
                                                 :alt="history.countryCode"
                                                 :title="history.countryCode"
                                                 @error="$event.target.style.display='none'"
                                                 class="rounded-0 me-1" style="height: 18px;">
                                            <span class="small font-monospace">{{ history.countryCode }}</span>
                                        </span>
                                        <span v-else class="text-muted">-</span>
                                    </td>
                                    <td>
                                        <span class="badge" :class="history.successYn === 'Y' ? 'bg-success' : 'bg-danger'">
                                            {{ history.successYn === 'Y' ? 'SUCCESS' : 'FAILED' }}
                                        </span>
                                    </td>
                                    <td>
                                        <span v-if="history.autoLoginYn === 'Y'" class="badge bg-info-subtle text-info-emphasis border border-info-subtle">AUTO</span>
                                        <span v-else class="text-muted">-</span>
                                    </td>
                                    <td>{{ formatTime(history.loginAt) }}</td>
                                    <td class="pe-3 small text-muted text-truncate" style="max-width: 300px;" :title="history.userAgent">
                                        {{ history.userAgent }}
                                    </td>
                                </tr>
                                <tr v-if="historyList.length === 0">
                                    <td colspan="8" class="text-center py-4 text-muted">No login history found.</td>
                                </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>

                <!-- Pagination -->
                <PaginationNav :page-info="pageInfo" @page-change="fetchPage" />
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
