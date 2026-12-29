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

import { createApp, ref, computed, onMounted } from 'vue';

export const meta = {
    title: 'Framework Logging',
    group: 'framework-menu',
    groupLabel: 'Framework',
    style: 'logging-page'
};

const LEVELS = ['TRACE', 'DEBUG', 'INFO', 'WARN', 'ERROR', 'OFF'];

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

function levelBadgeClass(level) {
    switch ((level || '').toUpperCase()) {
        case 'TRACE': return 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle';
        case 'DEBUG': return 'bg-info-subtle text-info-emphasis border border-info-subtle';
        case 'INFO': return 'bg-success-subtle text-success-emphasis border border-success-subtle';
        case 'WARN': return 'bg-warning-subtle text-warning-emphasis border border-warning-subtle';
        case 'ERROR': return 'bg-danger-subtle text-danger-emphasis border border-danger-subtle';
        case 'OFF': return 'bg-dark-subtle text-dark-emphasis border border-dark-subtle';
        default: return 'bg-light text-muted border';
    }
}

export function mount(container, routeContext) {
    const basePath = routeContext.basePath || '';

    const app = createApp({
        setup() {
            const myNodeId = ref('');
            const myGroupId = ref('');
            const groups = ref([]);
            const nodes = ref([]);
            const selectedGroup = ref(routeContext.query?.group || '');
            const selectedNodeId = ref(routeContext.query?.nodeId || '');
            const readOnly = ref(false);

            const applyScope = ref('node');
            const configuredOnly = ref(true);
            const searchKeyword = ref('');
            const levelFilter = ref('');

            const loggingStatus = ref(null);
            const loggers = ref([]);
            const loading = ref(true);
            const refreshing = ref(false);
            const savingKey = ref('');
            const errorMessage = ref('');
            const noticeMessage = ref('');

            const newGroupName = ref('');
            const newGroupLogger = ref('');
            const newGroupLevel = ref('DEBUG');

            const statusBadge = ref({ text: 'READY', badgeClass: 'bg-success' });

            const visibleNodes = computed(() => {
                const list = nodes.value || [];
                if (!selectedGroup.value) {
                    return list;
                }
                return list.filter(n => n.group === selectedGroup.value);
            });

            const filteredLoggers = computed(() => {
                const q = searchKeyword.value.trim().toLowerCase();
                const lvl = levelFilter.value.toUpperCase();
                return (loggers.value || []).filter(item => {
                    if (q && !item.name.toLowerCase().includes(q)) {
                        return false;
                    }
                    if (lvl && (item.effectiveLevel || '').toUpperCase() !== lvl) {
                        return false;
                    }
                    return true;
                });
            });

            const groupOverrideEntries = computed(() => {
                const overrides = loggingStatus.value?.groupOverrides || {};
                return Object.entries(overrides).map(([groupName, rules]) => ({
                    groupName,
                    rules: Object.entries(rules || {})
                }));
            });

            const loadLoggingData = async () => {
                statusBadge.value = { text: 'LOADING...', badgeClass: 'bg-warning' };
                loading.value = loggers.value.length === 0;
                refreshing.value = true;
                errorMessage.value = '';

                const params = new URLSearchParams({
                    group: selectedGroup.value || '',
                    nodeId: selectedNodeId.value || '',
                    configuredOnly: configuredOnly.value ? 'true' : 'false'
                });
                if (searchKeyword.value.trim()) {
                    params.set('filter', searchKeyword.value.trim());
                }

                try {
                    const res = await fetch(`${basePath}/framework/logging/data?${params.toString()}`);
                    const data = await res.json();
                    if (res.ok && data.status) {
                        loggingStatus.value = data.status;
                        loggers.value = data.loggers || [];
                        if (data.nodeId && !selectedNodeId.value) {
                            selectedNodeId.value = data.nodeId;
                        }
                        statusBadge.value = { text: 'READY', badgeClass: 'bg-success' };
                    } else {
                        errorMessage.value = data.error?.message || data.error || 'Failed to load logging status.';
                        statusBadge.value = { text: 'ERROR', badgeClass: 'bg-danger' };
                    }
                } catch (err) {
                    errorMessage.value = err?.message || 'Failed to query logging data.';
                    statusBadge.value = { text: 'FAILED', badgeClass: 'bg-danger' };
                } finally {
                    loading.value = false;
                    refreshing.value = false;
                }
            };

            const onGroupChange = async () => {
                const matching = visibleNodes.value;
                selectedNodeId.value = matching.length > 0 ? matching[0].id : '';
                await loadLoggingData();
            };

            const onNodeChange = async () => {
                await loadLoggingData();
            };

            const toggleConfiguredOnly = async (only) => {
                if (configuredOnly.value === only) return;
                configuredOnly.value = only;
                await loadLoggingData();
            };

            const postForm = async (path, payload) => {
                const body = new URLSearchParams(payload);
                const res = await fetch(`${basePath}${path}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
                    body: body.toString()
                });
                const data = await res.json();
                if (!res.ok) {
                    throw new Error(data.error?.message || data.error || `Request failed (${res.status})`);
                }
                return data;
            };

            const changeLoggerLevel = async (loggerName, level) => {
                if (readOnly.value) return;
                savingKey.value = loggerName;
                errorMessage.value = '';
                noticeMessage.value = '';
                try {
                    const data = await postForm('/framework/logging/level', {
                        group: selectedGroup.value || '',
                        nodeId: selectedNodeId.value || '',
                        scope: applyScope.value,
                        loggerName,
                        level: level || 'INHERIT'
                    });
                    if (data.status) {
                        loggingStatus.value = data.status;
                    }
                    noticeMessage.value = level
                        ? `Updated ${loggerName} -> ${level} (scope: ${applyScope.value})`
                        : `Reset ${loggerName} to inherited level (scope: ${applyScope.value})`;
                    await loadLoggingData();
                } catch (err) {
                    errorMessage.value = err?.message || 'Failed to update logger level.';
                } finally {
                    savingKey.value = '';
                }
            };

            const addOrUpdateGroupRule = async () => {
                if (readOnly.value) return;
                const gName = newGroupName.value.trim();
                const lName = newGroupLogger.value.trim();
                if (!gName || !lName) {
                    errorMessage.value = 'Both Logging Group and Logger/Package name are required.';
                    return;
                }
                savingKey.value = `group:${gName}:${lName}`;
                errorMessage.value = '';
                noticeMessage.value = '';
                try {
                    const data = await postForm('/framework/logging/group-level', {
                        group: selectedGroup.value || '',
                        nodeId: selectedNodeId.value || '',
                        scope: applyScope.value,
                        groupName: gName,
                        loggerName: lName,
                        level: newGroupLevel.value
                    });
                    if (data.status) {
                        loggingStatus.value = data.status;
                    }
                    noticeMessage.value = `Applied group override [${gName}] ${lName} -> ${newGroupLevel.value}`;
                    newGroupLogger.value = '';
                } catch (err) {
                    errorMessage.value = err?.message || 'Failed to apply group override.';
                } finally {
                    savingKey.value = '';
                }
            };

            const removeGroupRule = async (groupName, loggerName) => {
                if (readOnly.value) return;
                savingKey.value = `group:${groupName}:${loggerName}`;
                errorMessage.value = '';
                try {
                    const data = await postForm('/framework/logging/group-level', {
                        group: selectedGroup.value || '',
                        nodeId: selectedNodeId.value || '',
                        scope: applyScope.value,
                        groupName,
                        loggerName,
                        level: 'INHERIT'
                    });
                    if (data.status) {
                        loggingStatus.value = data.status;
                    }
                } catch (err) {
                    errorMessage.value = err?.message || 'Failed to remove group override.';
                } finally {
                    savingKey.value = '';
                }
            };

            const resetGroup = async (groupName) => {
                if (readOnly.value) return;
                savingKey.value = `reset:${groupName || 'ALL'}`;
                errorMessage.value = '';
                try {
                    const data = await postForm('/framework/logging/group-reset', {
                        group: selectedGroup.value || '',
                        nodeId: selectedNodeId.value || '',
                        scope: applyScope.value,
                        groupName: groupName || ''
                    });
                    if (data.status) {
                        loggingStatus.value = data.status;
                    }
                    noticeMessage.value = groupName
                        ? `Cleared overrides for group '${groupName}'.`
                        : 'Cleared all logging group overrides.';
                } catch (err) {
                    errorMessage.value = err?.message || 'Failed to reset group overrides.';
                } finally {
                    savingKey.value = '';
                }
            };

            onMounted(async () => {
                let state = readSsrInitialState();
                if (!state) {
                    try {
                        const res = await fetch(`${basePath}/framework/logging/init`);
                        if (res.ok) {
                            state = await res.json();
                        }
                    } catch (err) {
                        console.error('Failed to fetch logging init state:', err);
                    }
                }
                if (state) {
                    myNodeId.value = state.myNodeId || '';
                    myGroupId.value = state.myGroupId || '';
                    groups.value = state.groups || [];
                    nodes.value = state.nodes || [];
                    selectedGroup.value = state.selectedGroup || '';
                    selectedNodeId.value = state.selectedNodeId || state.myNodeId || '';
                    readOnly.value = Boolean(state.readOnly);
                }
                await loadLoggingData();
            });

            return {
                LEVELS,
                myNodeId,
                myGroupId,
                groups,
                visibleNodes,
                selectedGroup,
                selectedNodeId,
                readOnly,
                applyScope,
                configuredOnly,
                searchKeyword,
                levelFilter,
                loggingStatus,
                filteredLoggers,
                groupOverrideEntries,
                loading,
                refreshing,
                savingKey,
                errorMessage,
                noticeMessage,
                newGroupName,
                newGroupLogger,
                newGroupLevel,
                statusBadge,
                levelBadgeClass,
                loadLoggingData,
                onGroupChange,
                onNodeChange,
                toggleConfiguredOnly,
                changeLoggerLevel,
                addOrUpdateGroupRule,
                removeGroupRule,
                resetGroup
            };
        },
        template: `
            <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-3 mb-3">
                <div>
                    <div class="d-flex align-items-center gap-2 mb-1">
                        <h3 class="fw-bold mb-0"><i class="bi bi-journal-text me-2"></i> Framework Logging</h3>
                        <span v-if="readOnly" class="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle">READ-ONLY (DEMO/VIEWER)</span>
                    </div>
                    <p class="text-muted mb-0 small">Inspect runtime logging engine status and dynamically adjust global or per-group logger levels</p>
                </div>
            </div>

            <div class="card target-selector mb-3">
                <div class="row align-items-center g-2">
                    <div v-if="groups.length > 0" class="col-12 col-md-auto">
                        <label for="log-target-group" class="fw-bold small text-muted text-uppercase me-2">Group</label>
                        <select id="log-target-group" v-model="selectedGroup" @change="onGroupChange" class="form-select form-select-sm d-inline-block w-auto">
                            <option value="">All / Local ({{ myGroupId || 'default' }})</option>
                            <option v-for="g in groups" :key="g.name" :value="g.name">{{ g.name }} ({{ g.nodeCount }})</option>
                        </select>
                    </div>
                    <div v-if="visibleNodes.length > 0" class="col-12 col-md-auto">
                        <label for="log-target-node" class="fw-bold small text-muted text-uppercase me-2">Node</label>
                        <select id="log-target-node" v-model="selectedNodeId" @change="onNodeChange" class="form-select form-select-sm d-inline-block w-auto">
                            <option v-for="n in visibleNodes" :key="n.id" :value="n.id">{{ n.title || n.id }} ({{ n.status }})</option>
                        </select>
                    </div>
                    <div v-if="!readOnly && visibleNodes.length > 1" class="col-12 col-md-auto">
                        <label for="log-apply-scope" class="fw-bold small text-muted text-uppercase me-2">Apply Scope</label>
                        <select id="log-apply-scope" v-model="applyScope" class="form-select form-select-sm d-inline-block w-auto">
                            <option value="node">Selected Node</option>
                            <option value="group">Target Group</option>
                            <option value="cluster">Entire Cluster</option>
                        </select>
                    </div>
                    <div class="col-auto">
                        <button type="button" class="btn btn-sm btn-outline-secondary" title="Refresh Logging State" @click="loadLoggingData">
                            <i class="bi bi-arrow-clockwise" :class="{ spin: refreshing }"></i>
                        </button>
                    </div>
                    <div class="col text-end">
                        <span class="badge status-pill" :class="statusBadge.badgeClass">{{ statusBadge.text }}</span>
                    </div>
                </div>
            </div>

            <div v-if="errorMessage" class="alert alert-danger py-2 px-3 small mb-3">
                <i class="bi bi-exclamation-octagon-fill me-1"></i> {{ errorMessage }}
            </div>
            <div v-if="noticeMessage" class="alert alert-success py-2 px-3 small mb-3">
                <i class="bi bi-check-circle-fill me-1"></i> {{ noticeMessage }}
            </div>

            <div v-if="loggingStatus" class="card shadow-sm mb-3">
                <div class="card-body py-2 px-3">
                    <div class="row g-2 small align-items-center">
                        <div class="col-md-3">
                            <span class="text-muted">Engine Mode:</span>
                            <span class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle ms-1">{{ loggingStatus.engineMode }}</span>
                        </div>
                        <div class="col-md-3 text-truncate" :title="loggingStatus.logsDir || ''">
                            <span class="text-muted">Logs Dir:</span>
                            <code class="ms-1">{{ loggingStatus.logsDir || '(default)' }}</code>
                        </div>
                        <div class="col-md-3">
                            <span class="text-muted">Boot Replay:</span>
                            <strong class="ms-1">{{ loggingStatus.replayedBootEventCount }}</strong> events
                        </div>
                        <div class="col-md-3">
                            <span class="text-muted">Appenders:</span>
                            <span v-for="appName in loggingStatus.activeAppenders" :key="appName"
                                  class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle ms-1">{{ appName }}</span>
                        </div>
                    </div>
                </div>
            </div>

            <div class="row gx-3">
                <div class="col-lg-8 mb-3">
                    <div class="card shadow-sm">
                        <div class="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
                            <div class="btn-group btn-group-sm">
                                <button type="button" class="btn" :class="configuredOnly ? 'btn-primary' : 'btn-outline-secondary'"
                                        @click="toggleConfiguredOnly(true)">Configured Only</button>
                                <button type="button" class="btn" :class="!configuredOnly ? 'btn-primary' : 'btn-outline-secondary'"
                                        @click="toggleConfiguredOnly(false)">All Loggers</button>
                            </div>
                            <div class="d-flex flex-wrap align-items-center gap-2">
                                <select v-model="levelFilter" class="form-select form-select-sm w-auto">
                                    <option value="">All Levels</option>
                                    <option v-for="lvl in LEVELS" :key="lvl" :value="lvl">{{ lvl }}</option>
                                </select>
                                <div class="input-group input-group-sm" style="width: 240px;">
                                    <span class="input-group-text bg-transparent"><i class="bi bi-search"></i></span>
                                    <input type="text" v-model="searchKeyword" class="form-control" placeholder="Search logger name..." @keyup.enter="loadLoggingData"/>
                                </div>
                            </div>
                        </div>
                        <div class="table-responsive" style="max-height: 540px; overflow-y: auto;">
                            <table class="table table-hover table-sm align-middle mb-0">
                                <thead class="sticky-top bg-body">
                                    <tr>
                                        <th>Logger</th>
                                        <th style="width: 110px;">Configured</th>
                                        <th style="width: 110px;">Effective</th>
                                        <th v-if="!readOnly" style="width: 280px;">Adjust Level</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr v-if="loading">
                                        <td :colspan="readOnly ? 3 : 4" class="text-center py-4 text-muted">Loading loggers...</td>
                                    </tr>
                                    <tr v-else-if="filteredLoggers.length === 0">
                                        <td :colspan="readOnly ? 3 : 4" class="text-center py-4 text-muted">No matching loggers found.</td>
                                    </tr>
                                    <tr v-else v-for="item in filteredLoggers" :key="item.name">
                                        <td class="font-monospace small text-break">{{ item.name }}</td>
                                        <td>
                                            <span v-if="item.configuredLevel" class="badge" :class="levelBadgeClass(item.configuredLevel)">{{ item.configuredLevel }}</span>
                                            <span v-else class="text-muted small">(inherit)</span>
                                        </td>
                                        <td>
                                            <span class="badge" :class="levelBadgeClass(item.effectiveLevel)">{{ item.effectiveLevel }}</span>
                                        </td>
                                        <td v-if="!readOnly">
                                            <div class="btn-group btn-group-sm">
                                                <button v-for="lvl in LEVELS" :key="lvl" type="button"
                                                        class="btn btn-outline-secondary py-0 px-1"
                                                        style="font-size: 0.7rem;"
                                                        :class="{ active: item.configuredLevel === lvl }"
                                                        :disabled="savingKey === item.name"
                                                        @click="changeLoggerLevel(item.name, lvl)">{{ lvl }}</button>
                                                <button v-if="item.name !== 'ROOT' && item.configuredLevel"
                                                        type="button"
                                                        class="btn btn-outline-danger py-0 px-1"
                                                        style="font-size: 0.7rem;"
                                                        title="Reset to inherited level"
                                                        :disabled="savingKey === item.name"
                                                        @click="changeLoggerLevel(item.name, null)">Reset</button>
                                            </div>
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>

                <div class="col-lg-4 mb-3">
                    <div class="card shadow-sm">
                        <div class="card-header d-flex justify-content-between align-items-center">
                            <span class="fw-bold small"><i class="bi bi-funnel me-1"></i> Per-Group Tracing (TurboFilter)</span>
                            <button v-if="!readOnly && groupOverrideEntries.length > 0"
                                    type="button"
                                    class="btn btn-sm btn-outline-danger py-0"
                                    @click="resetGroup('')">Reset All</button>
                        </div>
                        <div class="card-body">
                            <div v-if="!readOnly" class="mb-3 pb-3 border-bottom">
                                <div class="mb-2">
                                    <label class="form-label small text-muted mb-1">Logging Group</label>
                                    <input type="text" v-model="newGroupName" class="form-control form-control-sm" placeholder="e.g. jpetstore"/>
                                </div>
                                <div class="mb-2">
                                    <label class="form-label small text-muted mb-1">Logger / Package</label>
                                    <input type="text" v-model="newGroupLogger" class="form-control form-control-sm" placeholder="e.g. com.aspectran.mybatis"/>
                                </div>
                                <div class="d-flex gap-2">
                                    <select v-model="newGroupLevel" class="form-select form-select-sm">
                                        <option v-for="lvl in LEVELS" :key="lvl" :value="lvl">{{ lvl }}</option>
                                    </select>
                                    <button type="button" class="btn btn-sm btn-primary text-nowrap" @click="addOrUpdateGroupRule">Apply</button>
                                </div>
                            </div>

                            <div v-if="groupOverrideEntries.length === 0" class="text-muted small text-center py-3">
                                No per-group overrides active.
                            </div>
                            <div v-else class="d-flex flex-column gap-2">
                                <div v-for="grp in groupOverrideEntries" :key="grp.groupName" class="border rounded p-2">
                                    <div class="d-flex justify-content-between align-items-center mb-1">
                                        <strong class="small">{{ grp.groupName }}</strong>
                                        <button v-if="!readOnly" type="button" class="btn btn-link btn-sm text-danger p-0 text-decoration-none"
                                                @click="resetGroup(grp.groupName)">Clear</button>
                                    </div>
                                    <div v-for="[loggerName, lvl] in grp.rules" :key="loggerName"
                                         class="d-flex justify-content-between align-items-center small py-1 border-top">
                                        <span class="font-monospace text-truncate me-2" :title="loggerName">{{ loggerName }}</span>
                                        <div class="d-flex align-items-center gap-1">
                                            <span class="badge" :class="levelBadgeClass(lvl)">{{ lvl }}</span>
                                            <button v-if="!readOnly" type="button" class="btn-close" style="font-size: 0.6rem;"
                                                    title="Remove rule" @click="removeGroupRule(grp.groupName, loggerName)"></button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `
    });

    app.mount(container);

    return () => {
        app.unmount();
    };
}
