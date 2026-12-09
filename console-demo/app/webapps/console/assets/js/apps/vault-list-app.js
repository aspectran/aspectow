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

import { createApp, ref, reactive, computed, onMounted, onUnmounted } from 'vue';
import { PaginationNav } from '@console/components/PaginationNav.js';

export const meta = {
    title: 'Vault',
    group: 'security-menu',
    groupLabel: 'Security',
    style: 'vault-page'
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

function toTimestampMs(val) {
    if (!val) return null;
    if (typeof window.parseToDayjs === 'function') {
        const d = window.parseToDayjs(val);
        return d && d.isValid() ? d.valueOf() : null;
    }
    const ms = Date.parse(val);
    return isNaN(ms) ? null : ms;
}

function formatTime(val, fmt = 'YYYY-MM-DD HH:mm:ss') {
    if (!val) return '-';
    if (typeof window.formatDateTime === 'function') {
        return window.formatDateTime(val, fmt);
    }
    return String(val);
}

export function mount(container, routeContext) {
    const basePath = routeContext.basePath || '';

    const app = createApp({
        components: { PaginationNav },
        setup() {
            const loading = ref(true);
            const vaultList = ref([]);
            const pageInfo = ref(null);
            const searchKeyword = ref(routeContext.query?.searchKeyword || '');
            const encryptionAlgorithm = ref('');
            const encryptionSalt = ref('');
            const serverNow = ref(Date.now());
            const permissions = ref({ isSuperAdmin: false });

            const hideExpired = ref(false);
            const pageSizeMode = ref('auto');
            const currentPage = ref(parseInt(routeContext.query?.page || '1', 10) || 1);

            const sysPwdVisible = ref(false);
            const sysPwdValue = ref('********');
            const copiedVaultId = ref(null);
            let copyTimerId = null;

            // Vault modal state
            const vaultModalRef = ref(null);
            const verifyModalRef = ref(null);
            const isEditMode = ref(false);
            const saving = ref(false);
            const plainTextHelp = ref('This value will be encrypted and stored.');
            const plainTextError = ref('');
            const form = reactive({
                vaultId: '',
                label: '',
                tokenType: 'SIMPLE',
                plainText: '',
                description: '',
                expirationMinutes: ''
            });

            // Verify modal state
            const verifyResult = ref({
                success: false,
                text: ''
            });

            const totalTokenCount = computed(() => {
                if (pageInfo.value && pageInfo.value.totalElements != null) {
                    return pageInfo.value.totalElements;
                }
                return vaultList.value.length;
            });

            const isExpired = (v) => {
                if (!v || !v.validUntil) return false;
                const expMs = toTimestampMs(v.validUntil);
                if (expMs === null) return false;
                return expMs < serverNow.value;
            };

            const filteredVaultList = computed(() => {
                if (!hideExpired.value) return vaultList.value;
                return vaultList.value.filter((v) => !isExpired(v));
            });

            const getTokenTypeBadgeClass = (tokenType) => {
                if (tokenType === 'SIMPLE') return 'badge bg-secondary';
                if (tokenType === 'PERSISTENT') return 'badge bg-info';
                return 'badge bg-primary';
            };

            const resolvePageSizeForRequest = () => {
                if (pageSizeMode.value === 'auto') {
                    const size = typeof window.calculateAutoPageSize === 'function'
                        ? window.calculateAutoPageSize(360, 49)
                        : 10;
                    if (typeof window.setCookie === 'function') {
                        window.setCookie('vault_list_page_size', size, 30);
                        window.setCookie('vault_list_page_size_mode', 'auto', 30);
                    }
                    return size;
                }
                const size = parseInt(pageSizeMode.value, 10) || 10;
                if (typeof window.setCookie === 'function') {
                    window.setCookie('vault_list_page_size', size, 30);
                    window.setCookie('vault_list_page_size_mode', 'manual', 30);
                }
                return size;
            };

            const syncUrl = (page, keyword) => {
                const url = new URL(window.location.href);
                if (keyword) url.searchParams.set('searchKeyword', keyword);
                else url.searchParams.delete('searchKeyword');
                if (page > 1) url.searchParams.set('page', String(page));
                else url.searchParams.delete('page');
                window.history.replaceState(window.history.state || {}, '', url);
            };

            const applyInitData = (data) => {
                vaultList.value = data.vaultList || [];
                pageInfo.value = data.pageInfo || null;
                searchKeyword.value = data.searchKeyword || '';
                encryptionAlgorithm.value = data.encryptionAlgorithm || '';
                encryptionSalt.value = data.encryptionSalt || '';
                serverNow.value = toTimestampMs(data.now) || Date.now();
                if (data.permissions) {
                    permissions.value = data.permissions;
                }
            };

            const fetchVaultList = async (page = 1) => {
                currentPage.value = page;
                const trimmedKeyword = searchKeyword.value.trim();
                const size = resolvePageSizeForRequest();
                syncUrl(page, trimmedKeyword);

                const params = new URLSearchParams();
                if (trimmedKeyword) params.set('searchKeyword', trimmedKeyword);
                params.set('page', String(page));
                params.set('size', String(size));

                try {
                    const response = await fetch(`${basePath}/vault/init?${params.toString()}`);
                    const res = await response.json();
                    const data = res.success ? res.data : res;
                    applyInitData(data);
                } catch (err) {
                    console.error('Failed to load vault list:', err);
                }
            };

            const performSearch = () => {
                fetchVaultList(1);
            };

            const clearSearch = () => {
                searchKeyword.value = '';
                fetchVaultList(1);
            };

            const onPageSizeChange = () => {
                fetchVaultList(1);
            };

            const toggleSystemPassword = async () => {
                if (sysPwdVisible.value) {
                    sysPwdValue.value = '********';
                    sysPwdVisible.value = false;
                    return;
                }
                try {
                    const response = await fetch(`${basePath}/vault/encryption-password`, {
                        method: 'POST'
                    });
                    const res = await response.json();
                    if (res.success) {
                        sysPwdValue.value = res.data;
                        sysPwdVisible.value = true;
                    } else {
                        alert('Failed to fetch password');
                    }
                } catch {
                    alert('System error occurred');
                }
            };

            const copyTokenValue = async (v) => {
                if (!v || !v.encryptedValue) return;
                try {
                    await navigator.clipboard.writeText(v.encryptedValue);
                    copiedVaultId.value = v.vaultId;
                    if (copyTimerId) clearTimeout(copyTimerId);
                    copyTimerId = setTimeout(() => {
                        copiedVaultId.value = null;
                        copyTimerId = null;
                    }, 2000);
                } catch (err) {
                    console.error('Failed to copy:', err);
                }
            };

            const updatePlainTextHelpForType = (type) => {
                if (isEditMode.value) {
                    plainTextHelp.value = 'Token value and type cannot be modified after issuance.';
                } else if (type === 'SIMPLE') {
                    plainTextHelp.value = 'Simple raw encryption for config values.';
                } else {
                    plainTextHelp.value = 'Enter data in APON format (e.g. { key: value }).';
                }
            };

            const openVaultModal = async (v = null) => {
                plainTextError.value = '';
                if (v) {
                    isEditMode.value = true;
                    form.vaultId = v.vaultId;
                    form.label = v.label || '';
                    form.description = v.description || '';
                    form.tokenType = v.tokenType || 'SIMPLE';
                    form.plainText = '';

                    let remainingMinutes = '';
                    if (v.validUntil) {
                        const expMs = toTimestampMs(v.validUntil);
                        if (expMs !== null) {
                            const diffMs = expMs - Date.now();
                            if (diffMs > 0) {
                                remainingMinutes = String(Math.ceil(diffMs / 1000 / 60));
                            }
                        }
                    }
                    form.expirationMinutes = remainingMinutes;
                    updatePlainTextHelpForType(form.tokenType);

                    if (vaultModalRef.value && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                        bootstrap.Modal.getOrCreateInstance(vaultModalRef.value).show();
                    }

                    if (v.encryptedValue) {
                        try {
                            const body = new URLSearchParams({
                                encryptedValue: v.encryptedValue,
                                tokenType: form.tokenType
                            });
                            const response = await fetch(`${basePath}/vault/decrypt`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
                                body: body.toString()
                            });
                            const res = await response.json();
                            if (res.success) {
                                form.plainText = res.data;
                            } else {
                                const msg = res.error?.message || 'Decryption failed.';
                                form.plainText = `[${msg}]`;
                                plainTextError.value = msg;
                            }
                        } catch {
                            plainTextError.value = 'Decryption failed.';
                        }
                    }
                } else {
                    isEditMode.value = false;
                    form.vaultId = '';
                    form.label = '';
                    form.tokenType = 'SIMPLE';
                    form.plainText = '';
                    form.description = '';
                    form.expirationMinutes = '';
                    updatePlainTextHelpForType('SIMPLE');

                    if (vaultModalRef.value && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                        bootstrap.Modal.getOrCreateInstance(vaultModalRef.value).show();
                    }
                }
            };

            const saveVault = async () => {
                if (!form.label.trim()) {
                    alert('Label is required.');
                    return;
                }
                if (!isEditMode.value && !form.plainText) {
                    alert('Value to encrypt is required.');
                    return;
                }

                saving.value = true;
                const body = new URLSearchParams();
                if (form.vaultId) body.set('vaultId', String(form.vaultId));
                body.set('label', form.label);
                body.set('tokenType', form.tokenType);
                body.set('plainText', form.plainText);
                body.set('description', form.description);
                if (form.expirationMinutes !== '' && form.expirationMinutes !== null) {
                    body.set('expirationMinutes', String(form.expirationMinutes));
                }

                try {
                    const response = await fetch(`${basePath}/vault/save`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
                        body: body.toString()
                    });
                    const res = await response.json();
                    if (res.success) {
                        if (vaultModalRef.value && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                            bootstrap.Modal.getInstance(vaultModalRef.value)?.hide();
                        }
                        await fetchVaultList(isEditMode.value ? currentPage.value : 1);
                    } else {
                        const msg = res.error?.message || 'Unknown error';
                        alert(`Error: ${msg}`);
                    }
                } catch {
                    alert('Error saving token.');
                } finally {
                    saving.value = false;
                }
            };

            const deleteVault = async (vaultId) => {
                if (!confirm('Are you sure you want to delete this token from vault?')) {
                    return;
                }
                try {
                    const body = new URLSearchParams({ vaultId: String(vaultId) });
                    const response = await fetch(`${basePath}/vault/delete`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
                        body: body.toString()
                    });
                    if (response.ok) {
                        await fetchVaultList(currentPage.value);
                    } else {
                        alert('Error deleting token.');
                    }
                } catch {
                    alert('Error deleting token.');
                }
            };

            const verifyToken = async (v) => {
                try {
                    const body = new URLSearchParams({
                        encryptedValue: v.encryptedValue,
                        tokenType: v.tokenType
                    });
                    const response = await fetch(`${basePath}/vault/decrypt`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
                        body: body.toString()
                    });
                    const res = await response.json();
                    if (res.success) {
                        verifyResult.value = { success: true, text: res.data };
                    } else {
                        verifyResult.value = { success: false, text: res.error?.message || 'Decryption failed.' };
                    }
                } catch {
                    verifyResult.value = { success: false, text: 'System error occurred.' };
                }

                if (verifyModalRef.value && typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                    bootstrap.Modal.getOrCreateInstance(verifyModalRef.value).show();
                }
            };

            onMounted(async () => {
                if (typeof window.getCookie === 'function') {
                    const savedMode = window.getCookie('vault_list_page_size_mode') || 'auto';
                    const savedSize = window.getCookie('vault_list_page_size');
                    if (savedMode === 'auto') {
                        pageSizeMode.value = 'auto';
                    } else if (savedSize) {
                        pageSizeMode.value = savedSize;
                    }
                }

                let initial = readSsrInitialState();
                if (!initial) {
                    const size = resolvePageSizeForRequest();
                    const params = new URLSearchParams();
                    if (searchKeyword.value.trim()) params.set('searchKeyword', searchKeyword.value.trim());
                    params.set('page', String(currentPage.value));
                    params.set('size', String(size));
                    const response = await fetch(`${basePath}/vault/init?${params.toString()}`);
                    const res = await response.json();
                    initial = res.success ? res.data : res;
                }

                applyInitData(initial);
                loading.value = false;
            });

            onUnmounted(() => {
                if (copyTimerId) {
                    clearTimeout(copyTimerId);
                    copyTimerId = null;
                }
            });

            return {
                basePath,
                loading,
                vaultList,
                filteredVaultList,
                pageInfo,
                totalTokenCount,
                searchKeyword,
                encryptionAlgorithm,
                encryptionSalt,
                permissions,
                hideExpired,
                pageSizeMode,
                sysPwdVisible,
                sysPwdValue,
                copiedVaultId,
                vaultModalRef,
                verifyModalRef,
                isEditMode,
                saving,
                plainTextHelp,
                plainTextError,
                form,
                verifyResult,
                isExpired,
                formatTime,
                getTokenTypeBadgeClass,
                performSearch,
                clearSearch,
                onPageSizeChange,
                fetchVaultList,
                toggleSystemPassword,
                copyTokenValue,
                updatePlainTextHelpForType,
                openVaultModal,
                saveVault,
                deleteVault,
                verifyToken
            };
        },
        template: `
            <div v-if="loading" class="text-center py-5 text-muted">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div>
                Loading Vault...
            </div>
            <template v-else>
                <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-3 mb-3">
                    <div class="d-flex justify-content-between align-items-start">
                        <div>
                            <div class="d-flex align-items-center gap-2 mb-1">
                                <h3 class="fw-bold mb-0"><i class="bi bi-safe me-2"></i> Vault Management</h3>
                            </div>
                            <p class="text-muted mb-0 small">Aspectran PBE-based Security Token Storage</p>
                        </div>
                    </div>
                    <div class="d-flex flex-column align-items-end justify-content-end gap-2">
                        <div class="d-flex flex-wrap justify-content-end align-items-center gap-2">
                            <span class="badge bg-secondary-subtle text-secondary border border-secondary-subtle fw-semibold text-nowrap me-2" id="total-vault-count">
                                {{ totalTokenCount }} Tokens
                            </span>
                            <div class="form-check form-switch mb-0 text-nowrap">
                                <input class="form-check-input" type="checkbox" id="hideExpired" v-model="hideExpired">
                                <label class="form-check-label small text-muted" for="hideExpired">Hide Expired</label>
                            </div>
                            <div class="input-group input-group-sm" style="width: 180px;">
                                <span class="input-group-text cursor-pointer" @click="performSearch"><i class="bi bi-search"></i></span>
                                <input type="text"
                                       id="vault-search"
                                       class="form-control"
                                       placeholder="Search..."
                                       v-model="searchKeyword"
                                       @keydown.enter.prevent="performSearch">
                                <button v-if="searchKeyword" class="btn btn-outline-secondary" type="button" @click="clearSearch" title="Clear search">
                                    <i class="bi bi-x"></i>
                                </button>
                            </div>
                            <select class="form-select form-select-sm w-auto" id="pageSizeSelect" v-model="pageSizeMode" @change="onPageSizeChange">
                                <option value="auto">Auto</option>
                                <option value="10">10 / page</option>
                                <option value="20">20 / page</option>
                                <option value="30">30 / page</option>
                                <option value="50">50 / page</option>
                                <option value="100">100 / page</option>
                            </select>
                        </div>
                        <div class="d-flex flex-wrap flex-sm-nowrap justify-content-end align-items-center gap-2">
                            <a :href="basePath + '/vault/tool'" data-spa-route="vault-tool" class="btn btn-sm btn-outline-primary text-nowrap">
                                <i class="bi bi-tools"></i> Vault Tool
                            </a>
                            <button type="button" class="btn btn-sm btn-primary text-nowrap" @click="openVaultModal(null)">
                                <i class="bi bi-plus-lg"></i> New Token
                            </button>
                        </div>
                    </div>
                </div>

                <div class="card shadow-sm mb-3">
                    <div class="card-header bg-body-tertiary py-2">
                        <h6 class="mb-0 text-secondary small fw-bold"><i class="bi bi-shield-lock-fill me-2"></i> System Encryption Configuration</h6>
                    </div>
                    <div class="card-body py-2">
                        <div class="row align-items-center">
                            <div class="col-md-4 border-bottom-sm mb-2 mb-md-0">
                                <label class="small text-muted mb-0">Algorithm</label>
                                <div class="fw-bold font-monospace text-primary">{{ encryptionAlgorithm }}</div>
                            </div>
                            <div class="col-md-4 border-start-md border-bottom-sm mb-2 mb-md-0">
                                <label class="small text-muted mb-0">Password</label>
                                <div class="d-flex align-items-center">
                                    <input type="text"
                                           class="form-control form-control-sm font-monospace border-0 border-bottom rounded-0 bg-transparent p-0 fw-bold text-primary"
                                           :value="sysPwdValue"
                                           readonly
                                           id="sys_pwd"
                                           :style="{ '-webkit-text-security': sysPwdVisible ? 'none' : 'disc', width: 'auto', minWidth: '150px' }">
                                    <button v-if="permissions.isSuperAdmin"
                                            class="btn btn-link btn-sm text-secondary p-0 ms-2"
                                            type="button"
                                            @click="toggleSystemPassword"
                                            title="Show/Hide Password">
                                        <i class="bi" :class="sysPwdVisible ? 'bi-eye-slash' : 'bi-eye'"></i>
                                    </button>
                                </div>
                            </div>
                            <div class="col-md-4 border-start-md border-bottom-sm">
                                <label class="small text-muted mb-0">Salt</label>
                                <div class="fw-bold font-monospace text-primary">{{ encryptionSalt || '(none)' }}</div>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="card shadow-sm overflow-hidden">
                    <div class="card-body p-0">
                        <div class="table-responsive">
                            <table class="table table-hover table-striped text-nowrap mb-0 align-middle" id="vaultTable">
                                <thead>
                                    <tr>
                                        <th class="ps-3 text-muted small text-uppercase" style="width: 60px;">ID</th>
                                        <th class="text-muted small text-uppercase">Label</th>
                                        <th class="text-muted small text-uppercase">Type</th>
                                        <th class="text-muted small text-uppercase">Encrypted Value</th>
                                        <th class="text-muted small text-uppercase">Description</th>
                                        <th class="text-muted small text-uppercase">Expiration</th>
                                        <th class="text-muted small text-uppercase">Updated At</th>
                                        <th class="text-end pe-3 text-muted small text-uppercase">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr v-if="filteredVaultList.length === 0">
                                        <td colspan="8" class="text-center py-4 text-muted">No tokens found in vault.</td>
                                    </tr>
                                    <tr v-else v-for="v in filteredVaultList" :key="v.vaultId">
                                        <td class="ps-3">{{ v.vaultId }}</td>
                                        <td class="fw-bold">{{ v.label }}</td>
                                        <td>
                                            <span :class="getTokenTypeBadgeClass(v.tokenType)">{{ v.tokenType }}</span>
                                        </td>
                                        <td>
                                            <div class="input-group input-group-sm" style="max-width: 400px;">
                                                <input type="text"
                                                       class="form-control font-monospace"
                                                       :value="v.encryptedValue"
                                                       readonly
                                                       style="-webkit-text-security: disc;">
                                                <button class="btn btn-outline-secondary" type="button" @click="copyTokenValue(v)" title="Copy to clipboard">
                                                    <i class="bi" :class="copiedVaultId === v.vaultId ? 'bi-check-lg text-success' : 'bi-clipboard'"></i>
                                                </button>
                                                <button class="btn btn-outline-secondary" type="button" @click="verifyToken(v)" title="Verify Decryption">
                                                    <i class="bi bi-eye"></i>
                                                </button>
                                            </div>
                                        </td>
                                        <td class="small text-muted">{{ v.description }}</td>
                                        <td>
                                            <div v-if="v.validUntil" class="small">
                                                <span v-if="isExpired(v)" class="badge bg-danger">EXPIRED</span>
                                                <span v-else class="text-muted">{{ formatTime(v.validUntil, 'YYYY-MM-DD HH:mm') }}</span>
                                            </div>
                                            <span v-else class="text-muted small">-</span>
                                        </td>
                                        <td class="small text-muted">{{ formatTime(v.updatedAt) }}</td>
                                        <td class="text-end pe-3">
                                            <button type="button" class="btn btn-sm btn-outline-secondary me-1" @click="openVaultModal(v)">
                                                <i class="bi bi-pencil"></i>
                                            </button>
                                            <button type="button" class="btn btn-sm btn-outline-danger" @click="deleteVault(v.vaultId)">
                                                <i class="bi bi-trash"></i>
                                            </button>
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>

                <!-- Pagination -->
                <pagination-nav :page-info="pageInfo" @page-change="fetchVaultList" />

                <!-- Vault Modal -->
                <div ref="vaultModalRef" class="modal fade" id="vaultModal" tabindex="-1" aria-labelledby="vaultModalLabel" aria-hidden="true">
                    <div class="modal-dialog">
                        <div class="modal-content">
                            <form id="vaultForm" @submit.prevent="saveVault" autocomplete="off">
                                <div class="modal-header">
                                    <h5 class="modal-title" id="vaultModalLabel">{{ isEditMode ? 'View/Edit Token Meta' : 'New Token' }}</h5>
                                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                                </div>
                                <div class="modal-body">
                                    <div class="mb-3">
                                        <label for="label" class="form-label">Label</label>
                                        <input type="text" class="form-control" id="label" v-model="form.label" required placeholder="e.g. DB_PASSWORD">
                                    </div>
                                    <div class="mb-3">
                                        <label for="tokenType" class="form-label">Token Type</label>
                                        <select class="form-select"
                                                id="tokenType"
                                                v-model="form.tokenType"
                                                :disabled="isEditMode"
                                                @change="updatePlainTextHelpForType(form.tokenType)">
                                            <option value="SIMPLE">Simple (Raw Encryption)</option>
                                            <option value="PERSISTENT">Persistent (Data via APON)</option>
                                            <option value="TIME_LIMITED">Time-Limited (Data via APON + Expiry)</option>
                                        </select>
                                    </div>
                                    <div class="mb-3">
                                        <label for="plainText" class="form-label">
                                            {{ form.tokenType === 'SIMPLE' ? 'Plain Text Value' : 'APON Payload' }}
                                        </label>
                                        <textarea class="form-control font-monospace"
                                                  id="plainText"
                                                  v-model="form.plainText"
                                                  rows="3"
                                                  :readonly="isEditMode"
                                                  :required="!isEditMode"
                                                  placeholder="Enter value"></textarea>
                                        <div class="form-text">
                                            <span v-if="plainTextError" class="text-danger fw-bold">
                                                <i class="bi bi-exclamation-triangle me-1"></i>{{ plainTextError }}
                                            </span>
                                            <span v-else>{{ plainTextHelp }}</span>
                                        </div>
                                    </div>
                                    <div class="mb-3">
                                        <label for="description" class="form-label">Description</label>
                                        <textarea class="form-control" id="description" v-model="form.description" rows="2"></textarea>
                                    </div>
                                    <div v-show="form.tokenType === 'TIME_LIMITED'" class="mb-3">
                                        <label for="expirationMinutes" class="form-label">Expiration (Minutes)</label>
                                        <input type="number"
                                               class="form-control"
                                               id="expirationMinutes"
                                               v-model="form.expirationMinutes"
                                               :readonly="isEditMode"
                                               min="0"
                                               placeholder="0 for no expiration">
                                        <div class="form-text">Set validity period in minutes from now.</div>
                                    </div>
                                </div>
                                <div class="modal-footer">
                                    <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
                                    <button type="submit" class="btn btn-primary" :disabled="saving">Save &amp; Encrypt</button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>

                <!-- Verification Result Modal -->
                <div ref="verifyModalRef" class="modal fade" id="verifyModal" tabindex="-1" aria-hidden="true">
                    <div class="modal-dialog modal-md">
                        <div class="modal-content">
                            <div class="modal-header py-2">
                                <h6 class="modal-title">Decryption Result</h6>
                                <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                            </div>
                            <div class="modal-body">
                                <div v-if="verifyResult.success" class="decryption-result success text-center">
                                    <span class="text-primary fw-bold fs-5 font-monospace">{{ verifyResult.text }}</span>
                                </div>
                                <div v-else class="decryption-result failed">
                                    <div class="display-6 text-danger text-center pb-2"><i class="bi bi-x-circle-fill"></i></div>
                                    <span class="text-danger">{{ verifyResult.text }}</span>
                                </div>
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
