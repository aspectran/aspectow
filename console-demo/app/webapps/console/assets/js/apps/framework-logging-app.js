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
            const inspectedNodeId = ref('');
            const readOnly = ref(false);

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

            const isGroupBroadcast = computed(() => !selectedNodeId.value && visibleNodes.value.length > 1);

            const effectiveScope = computed(() => (isGroupBroadcast.value ? 'group' : 'node'));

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

            const totalGroupRuleCount = computed(() =>
                groupOverrideEntries.value.reduce((sum, grp) => sum + grp.rules.length, 0)
            );

            const knownLoggerNames = computed(() =>
                (loggers.value || []).map(item => item.name)
            );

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
                        inspectedNodeId.value = data.nodeId || selectedNodeId.value || myNodeId.value || '';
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
                selectedNodeId.value = '';
                errorMessage.value = '';
                noticeMessage.value = '';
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

            const clearSearch = () => {
                searchKeyword.value = '';
            };

            const onSelectLoggerLevel = (loggerName, event) => {
                const value = event?.target?.value || '';
                changeLoggerLevel(loggerName, value || null);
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

            const formatTargetSummary = (data) => {
                if (isGroupBroadcast.value && Array.isArray(data?.broadcastResults)) {
                    const total = data.broadcastResults.length;
                    const succeeded = data.broadcastResults.filter(r => r.success).length;
                    const failed = data.broadcastResults.filter(r => !r.success);
                    if (failed.length > 0) {
                        errorMessage.value = 'Some nodes failed to update: ' +
                            failed.map(r => `${r.nodeId} (${r.error || 'error'})`).join(', ');
                    }
                    return `group '${selectedGroup.value}' (${succeeded}/${total} nodes)`;
                }
                const target = inspectedNodeId.value || selectedNodeId.value || myNodeId.value || 'local';
                return `node '${target}'`;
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
                        scope: effectiveScope.value,
                        loggerName,
                        level: level || 'INHERIT'
                    });
                    if (data.status) {
                        loggingStatus.value = data.status;
                    }
                    const targetSummary = formatTargetSummary(data);
                    noticeMessage.value = level
                        ? `Updated ${loggerName} -> ${level} on ${targetSummary}`
                        : `Switched ${loggerName} to inherited level on ${targetSummary}`;
                    await loadLoggingData();
                } catch (err) {
                    errorMessage.value = err?.message || 'Failed to update logger level.';
                } finally {
                    savingKey.value = '';
                }
            };

            const resetLoggerLevel = async (item) => {
                if (readOnly.value || !item) return;
                savingKey.value = item.name;
                errorMessage.value = '';
                noticeMessage.value = '';
                try {
                    const data = await postForm('/framework/logging/reset', {
                        group: selectedGroup.value || '',
                        nodeId: selectedNodeId.value || '',
                        scope: effectiveScope.value,
                        loggerName: item.name
                    });
                    if (data.status) {
                        loggingStatus.value = data.status;
                    }
                    const targetSummary = formatTargetSummary(data);
                    noticeMessage.value = item.initialLevel
                        ? `Reset ${item.name} to initial level (${item.initialLevel}) on ${targetSummary}`
                        : `Reset ${item.name} to inherited level on ${targetSummary}`;
                    await loadLoggingData();
                } catch (err) {
                    errorMessage.value = err?.message || 'Failed to reset logger level.';
                } finally {
                    savingKey.value = '';
                }
            };

            const isLevelModified = (item) =>
                (item?.configuredLevel || null) !== (item?.initialLevel || null);

            const resetButtonTitle = (item) =>
                item?.initialLevel
                    ? `Reset to initial level (${item.initialLevel})`
                    : 'Reset to inherited level';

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
                        scope: effectiveScope.value,
                        groupName: gName,
                        loggerName: lName,
                        level: newGroupLevel.value
                    });
                    if (data.status) {
                        loggingStatus.value = data.status;
                    }
                    noticeMessage.value = `Applied group override [${gName}] ${lName} -> ${newGroupLevel.value} on ${formatTargetSummary(data)}`;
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
                noticeMessage.value = '';
                try {
                    const data = await postForm('/framework/logging/group-level', {
                        group: selectedGroup.value || '',
                        nodeId: selectedNodeId.value || '',
                        scope: effectiveScope.value,
                        groupName,
                        loggerName,
                        level: 'INHERIT'
                    });
                    if (data.status) {
                        loggingStatus.value = data.status;
                    }
                    noticeMessage.value = `Removed group override [${groupName}] ${loggerName} on ${formatTargetSummary(data)}`;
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
                noticeMessage.value = '';
                try {
                    const data = await postForm('/framework/logging/group-reset', {
                        group: selectedGroup.value || '',
                        nodeId: selectedNodeId.value || '',
                        scope: effectiveScope.value,
                        groupName: groupName || ''
                    });
                    if (data.status) {
                        loggingStatus.value = data.status;
                    }
                    const targetSummary = formatTargetSummary(data);
                    noticeMessage.value = groupName
                        ? `Cleared overrides for group '${groupName}' on ${targetSummary}.`
                        : `Cleared all logging group overrides on ${targetSummary}.`;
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
                    selectedNodeId.value = state.selectedNodeId || '';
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
                inspectedNodeId,
                isGroupBroadcast,
                readOnly,
                configuredOnly,
                searchKeyword,
                levelFilter,
                loggingStatus,
                filteredLoggers,
                groupOverrideEntries,
                totalGroupRuleCount,
                knownLoggerNames,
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
                clearSearch,
                onSelectLoggerLevel,
                changeLoggerLevel,
                resetLoggerLevel,
                isLevelModified,
                resetButtonTitle,
                addOrUpdateGroupRule,
                removeGroupRule,
                resetGroup
            };
        },
        template: `
            <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-end gap-2 gap-md-3 mb-3">
                <div>
                    <div class="d-flex flex-wrap align-items-center gap-2 mb-1">
                        <h3 class="fw-bold mb-0"><i class="bi bi-journal-text me-2"></i>Framework Logging</h3>
                    </div>
                    <p class="text-muted mb-0 small">Inspect runtime logging engine status and dynamically adjust global or per-group logger levels</p>
                </div>
                <span v-if="readOnly" class="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle">READ-ONLY (DEMO/VIEWER)</span>
            </div>

            <div class="card target-selector mb-3">
                <div class="row align-items-center g-2">
                    <div v-if="groups.length > 0" class="col-12 col-md-6 col-lg-auto">
                        <div class="d-flex flex-column flex-sm-row align-items-sm-center gap-1 gap-sm-2">
                            <label for="log-target-group" class="fw-bold small text-muted text-uppercase text-nowrap mb-0">Group</label>
                            <select id="log-target-group" v-model="selectedGroup" @change="onGroupChange" class="form-select form-select-sm flex-grow-1" style="min-width: 0;">
                                <option v-if="!myGroupId" value="">Local ({{ myNodeId || 'default' }})</option>
                                <option v-for="g in groups" :key="g.name" :value="g.name">{{ g.name }} ({{ g.nodeCount }})</option>
                            </select>
                        </div>
                    </div>
                    <div v-if="visibleNodes.length > 1" class="col-12 col-md-6 col-lg-auto">
                        <div class="d-flex flex-column flex-sm-row align-items-sm-center gap-1 gap-sm-2">
                            <label for="log-target-node" class="fw-bold small text-muted text-uppercase text-nowrap mb-0">Target</label>
                            <select id="log-target-node" v-model="selectedNodeId" @change="onNodeChange" class="form-select form-select-sm flex-grow-1" style="min-width: 0;">
                                <option value="">All Nodes in Group ({{ visibleNodes.length }})</option>
                                <option v-for="n in visibleNodes" :key="n.id" :value="n.id" :disabled="n.status === 'dead'">{{ n.title || n.id }} ({{ n.status }})</option>
                            </select>
                        </div>
                    </div>
                    <div class="col-auto">
                        <button type="button" class="btn btn-sm btn-outline-secondary" title="Refresh Logging State" @click="loadLoggingData">
                            <i class="bi bi-arrow-clockwise" :class="{ spin: refreshing }"></i>
                            <span class="d-md-none ms-1">Refresh</span>
                        </button>
                    </div>
                    <div class="col text-end">
                        <div class="d-flex flex-wrap align-items-sm-center justify-content-end gap-1 gap-md-2">
                            <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">
                                <i class="bi me-1" :class="isGroupBroadcast ? 'bi-broadcast' : 'bi-hdd'"></i>
                                <span>Viewing: <strong>{{ inspectedNodeId }}</strong></span>
                                <span v-if="!readOnly && visibleNodes.length > 1" class="ms-1 opacity-75">
                                    ({{ isGroupBroadcast ? 'Applies to Group' : 'Single Node' }})
                                </span>
                            </span>
                            <span class="badge status-pill" :class="statusBadge.badgeClass">{{ statusBadge.text }}</span>
                        </div>
                    </div>
                </div>
            </div>

            <div v-if="errorMessage" class="alert alert-danger alert-dismissible small mb-3" role="alert">
                <i class="bi bi-exclamation-octagon-fill me-1"></i> {{ errorMessage }}
                <button type="button" class="btn-close" aria-label="Close" @click="errorMessage = ''"></button>
            </div>
            <div v-if="noticeMessage" class="alert alert-success alert-dismissible small mb-3" role="alert">
                <i class="bi bi-check-circle-fill me-1"></i> {{ noticeMessage }}
                <button type="button" class="btn-close" aria-label="Close" @click="noticeMessage = ''"></button>
            </div>

            <div v-if="loggingStatus" class="card shadow-sm mb-3">
                <div class="card-body py-2 px-3">
                    <div class="row g-2 small align-items-center">
                        <div class="col-6 col-xl-auto pe-xl-3">
                            <span class="text-muted">Engine:</span>
                            <span class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle ms-1">{{ loggingStatus.engineMode }}</span>
                        </div>
                        <div class="col-6 col-xl-auto pe-xl-3">
                            <span class="text-muted">Boot Replay:</span>
                            <strong class="ms-1">{{ loggingStatus.replayedBootEventCount }}</strong> events
                        </div>
                        <div class="col-12 col-md-6 col-xl d-flex align-items-baseline gap-1" style="min-width: 0;" :title="loggingStatus.logsDir || ''">
                            <span class="text-muted text-nowrap">Logs Dir:</span>
                            <code class="text-truncate d-inline-block" style="min-width: 0;">{{ loggingStatus.logsDir || '(default)' }}</code>
                        </div>
                        <div class="col-12 col-md-6 col-xl-auto d-flex flex-wrap align-items-center gap-1">
                            <span class="text-muted me-1">Appenders:</span>
                            <span v-for="appName in loggingStatus.activeAppenders" :key="appName"
                                  class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">{{ appName }}</span>
                        </div>
                    </div>
                </div>
            </div>

            <div class="row gx-3">
                <div class="col-xxl-8 mb-3">
                    <div class="card shadow-sm overflow-hidden">
                        <div class="card-header d-flex flex-column flex-md-row justify-content-between align-items-stretch align-items-md-center gap-2">
                            <div class="d-flex align-items-center justify-content-between gap-2">
                                <div class="btn-group btn-group-sm">
                                    <button type="button" class="btn" :class="configuredOnly ? 'btn-primary' : 'btn-outline-secondary'"
                                            @click="toggleConfiguredOnly(true)">Configured Only</button>
                                    <button type="button" class="btn" :class="!configuredOnly ? 'btn-primary' : 'btn-outline-secondary'"
                                            @click="toggleConfiguredOnly(false)">All Loggers</button>
                                </div>
                                <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">
                                    {{ filteredLoggers.length }}
                                </span>
                            </div>
                            <div class="d-flex flex-wrap flex-sm-nowrap align-items-center gap-2 flex-grow-1 flex-md-grow-0 justify-content-md-end">
                                <select v-model="levelFilter" class="form-select form-select-sm" style="width: auto; min-width: 110px;">
                                    <option value="">All Levels</option>
                                    <option v-for="lvl in LEVELS" :key="lvl" :value="lvl">{{ lvl }}</option>
                                </select>
                                <div class="input-group input-group-sm flex-grow-1 flex-md-grow-0" style="min-width: 170px;">
                                    <span class="input-group-text bg-transparent"><i class="bi bi-search"></i></span>
                                    <input type="text" v-model="searchKeyword" class="form-control" placeholder="Search logger name..." @keyup.enter="loadLoggingData"/>
                                    <button v-if="searchKeyword" type="button" class="btn btn-outline-secondary" title="Clear search" @click="clearSearch">
                                        <i class="bi bi-x"></i>
                                    </button>
                                </div>
                            </div>
                        </div>

                        <!-- Desktop / Tablet Table View (>= md) -->
                        <div class="d-none d-md-block table-responsive" style="max-height: 560px; overflow-y: auto;">
                            <table class="table table-hover table-sm align-middle mb-0">
                                <thead class="sticky-top bg-body">
                                    <tr>
                                        <th class="text-muted small text-uppercase ps-2">Logger</th>
                                        <th class="text-muted small text-uppercase" style="width: 90px;">Initial</th>
                                        <th class="text-muted small text-uppercase" style="width: 100px;">Configured</th>
                                        <th class="text-muted small text-uppercase" style="width: 90px;">Effective</th>
                                        <th v-if="!readOnly" class="text-nowrap text-muted small text-uppercase" style="width: 1%;">Adjust Level</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr v-if="loading">
                                        <td :colspan="readOnly ? 4 : 5" class="text-center py-4 text-muted">Loading loggers...</td>
                                    </tr>
                                    <tr v-else-if="filteredLoggers.length === 0">
                                        <td :colspan="readOnly ? 4 : 5" class="text-center py-4 text-muted">No matching loggers found.</td>
                                    </tr>
                                    <tr v-else v-for="item in filteredLoggers" :key="item.name"
                                        :class="{ 'table-warning': isLevelModified(item) }">
                                        <td class="small text-break ps-2">
                                            <div class="d-flex flex-wrap align-items-center gap-1">
                                                <span class="font-monospace" :class="{ 'fw-semibold': isLevelModified(item) }">{{ item.name }}</span>
                                                <span v-if="isLevelModified(item)"
                                                      class="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle"
                                                      style="font-size: 0.65rem;"
                                                      :title="resetButtonTitle(item)">Modified</span>
                                            </div>
                                        </td>
                                        <td>
                                            <span v-if="item.initialLevel" class="badge" :class="levelBadgeClass(item.initialLevel)">{{ item.initialLevel }}</span>
                                            <span v-else class="text-muted small">(inherit)</span>
                                        </td>
                                        <td>
                                            <span v-if="item.configuredLevel" class="badge" :class="levelBadgeClass(item.configuredLevel)">{{ item.configuredLevel }}</span>
                                            <span v-else class="text-muted small">(inherit)</span>
                                        </td>
                                        <td>
                                            <span class="badge" :class="levelBadgeClass(item.effectiveLevel)">{{ item.effectiveLevel }}</span>
                                        </td>
                                        <td v-if="!readOnly" class="pe-2">
                                            <!-- Compact dropdown + Reset for medium/laptop viewports -->
                                            <div class="d-flex d-xxl-none align-items-center gap-1">
                                                <select class="form-select form-select-sm py-0"
                                                        style="min-width: 105px;"
                                                        :value="item.configuredLevel || ''"
                                                        :disabled="savingKey === item.name"
                                                        @change="onSelectLoggerLevel(item.name, $event)">
                                                    <option v-if="item.name !== 'ROOT'" value="">(inherit)</option>
                                                    <option v-for="lvl in LEVELS" :key="lvl" :value="lvl">{{ lvl }}</option>
                                                </select>
                                                <button v-if="isLevelModified(item)"
                                                        type="button"
                                                        class="btn btn-sm btn-outline-danger py-0 px-2 text-nowrap"
                                                        :title="resetButtonTitle(item)"
                                                        :disabled="savingKey === item.name"
                                                        @click="resetLoggerLevel(item)">Reset</button>
                                            </div>
                                            <!-- Quick 1-click button group for wide screens (>= xxl) -->
                                            <div class="d-none d-xxl-flex btn-group btn-group-sm">
                                                <button v-for="lvl in LEVELS" :key="lvl" type="button"
                                                        class="btn btn-outline-secondary py-0 px-1"
                                                        style="font-size: 0.7rem;"
                                                        :class="{ active: item.configuredLevel === lvl }"
                                                        :disabled="savingKey === item.name"
                                                        @click="changeLoggerLevel(item.name, lvl)">{{ lvl }}</button>
                                                <button v-if="item.name !== 'ROOT'"
                                                        type="button"
                                                        class="btn btn-outline-secondary py-0 px-1"
                                                        style="font-size: 0.7rem;"
                                                        title="Inherit level from parent logger"
                                                        :class="{ active: !item.configuredLevel }"
                                                        :disabled="savingKey === item.name"
                                                        @click="changeLoggerLevel(item.name, null)">INHERIT</button>
                                                <button v-if="isLevelModified(item)"
                                                        type="button"
                                                        class="btn btn-outline-danger py-0 px-1"
                                                        style="font-size: 0.7rem;"
                                                        :title="resetButtonTitle(item)"
                                                        :disabled="savingKey === item.name"
                                                        @click="resetLoggerLevel(item)">Reset</button>
                                            </div>
                                        </td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>

                        <!-- Narrow / Mobile Card List View (< md) -->
                        <div class="d-md-none" style="max-height: 62vh; overflow-y: auto;">
                            <div v-if="loading" class="text-center py-4 text-muted small">Loading loggers...</div>
                            <div v-else-if="filteredLoggers.length === 0" class="text-center py-4 text-muted small">No matching loggers found.</div>
                            <div v-else class="list-group list-group-flush">
                                <div v-for="item in filteredLoggers" :key="item.name"
                                     class="list-group-item px-3 py-2"
                                     :class="{ 'list-group-item-warning': isLevelModified(item) }">
                                    <div class="d-flex flex-wrap align-items-center gap-1 mb-1">
                                        <span class="font-monospace small fw-semibold text-break">{{ item.name }}</span>
                                        <span v-if="isLevelModified(item)"
                                              class="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle"
                                              style="font-size: 0.65rem;"
                                              :title="resetButtonTitle(item)">Modified</span>
                                    </div>
                                    <div class="d-flex flex-wrap align-items-center justify-content-between gap-2">
                                        <div class="d-flex flex-wrap align-items-center gap-2 small">
                                            <span>
                                                <span class="text-muted me-1">Initial:</span>
                                                <span v-if="item.initialLevel" class="badge" :class="levelBadgeClass(item.initialLevel)">{{ item.initialLevel }}</span>
                                                <span v-else class="text-muted">(inherit)</span>
                                            </span>
                                            <span>
                                                <span class="text-muted me-1">Configured:</span>
                                                <span v-if="item.configuredLevel" class="badge" :class="levelBadgeClass(item.configuredLevel)">{{ item.configuredLevel }}</span>
                                                <span v-else class="text-muted">(inherit)</span>
                                            </span>
                                            <span>
                                                <span class="text-muted me-1">Effective:</span>
                                                <span class="badge" :class="levelBadgeClass(item.effectiveLevel)">{{ item.effectiveLevel }}</span>
                                            </span>
                                        </div>
                                        <button v-if="!readOnly && isLevelModified(item)"
                                                type="button"
                                                class="btn btn-sm btn-outline-danger py-0 px-2"
                                                style="font-size: 0.75rem;"
                                                :title="resetButtonTitle(item)"
                                                :disabled="savingKey === item.name"
                                                @click="resetLoggerLevel(item)">Reset</button>
                                    </div>
                                    <div v-if="!readOnly" class="d-grid gap-1 mt-2" style="grid-template-columns: repeat(3, minmax(0, 1fr));">
                                        <button v-for="lvl in LEVELS" :key="lvl" type="button"
                                                class="btn btn-sm py-1"
                                                style="font-size: 0.75rem;"
                                                :class="item.configuredLevel === lvl ? 'btn-primary' : 'btn-outline-secondary'"
                                                :disabled="savingKey === item.name"
                                                @click="changeLoggerLevel(item.name, lvl)">{{ lvl }}</button>
                                        <button v-if="item.name !== 'ROOT'" type="button"
                                                class="btn btn-sm py-1"
                                                style="grid-column: 1 / -1; font-size: 0.75rem;"
                                                :class="!item.configuredLevel ? 'btn-primary' : 'btn-outline-secondary'"
                                                :disabled="savingKey === item.name"
                                                @click="changeLoggerLevel(item.name, null)">INHERIT (from parent)</button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="col-xxl-4 mb-3">
                    <div class="card shadow-sm">
                        <div class="card-header d-flex flex-wrap justify-content-between align-items-center gap-2">
                            <span class="fw-bold small d-flex align-items-center gap-2">
                                <span><i class="bi bi-funnel me-1"></i> Per-Group Tracing (TurboFilter)</span>
                                <span v-if="totalGroupRuleCount > 0"
                                      class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle">
                                    {{ totalGroupRuleCount }}
                                </span>
                            </span>
                            <button v-if="!readOnly && groupOverrideEntries.length > 0"
                                    type="button"
                                    class="btn btn-xs btn-outline-danger py-0 text-nowrap ms-auto"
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
                                    <input type="text" v-model="newGroupLogger" list="known-logger-names" class="form-control form-control-sm" placeholder="e.g. com.aspectran.mybatis"/>
                                    <datalist id="known-logger-names">
                                        <option v-for="name in knownLoggerNames" :key="name" :value="name"/>
                                    </datalist>
                                </div>
                                <div class="d-flex gap-2">
                                    <select v-model="newGroupLevel" class="form-select form-select-sm">
                                        <option v-for="lvl in LEVELS" :key="lvl" :value="lvl">{{ lvl }}</option>
                                    </select>
                                    <button type="button" class="btn btn-sm btn-primary text-nowrap px-3" @click="addOrUpdateGroupRule">Apply</button>
                                </div>
                            </div>

                            <div v-if="groupOverrideEntries.length === 0" class="text-muted small text-center py-3">
                                No per-group overrides active.
                            </div>
                            <div v-else class="d-flex flex-column gap-2">
                                <div v-for="grp in groupOverrideEntries" :key="grp.groupName" class="border rounded p-2">
                                    <div class="d-flex justify-content-between align-items-center mb-1">
                                        <strong class="small text-break">{{ grp.groupName }}</strong>
                                        <button v-if="!readOnly" type="button" class="btn btn-link btn-sm text-danger p-0 text-decoration-none text-nowrap ms-2"
                                                @click="resetGroup(grp.groupName)">Clear</button>
                                    </div>
                                    <div v-for="[loggerName, lvl] in grp.rules" :key="loggerName"
                                         class="d-flex justify-content-between align-items-center small py-1 border-top gap-2">
                                        <span class="font-monospace text-truncate flex-grow-1" style="min-width: 0;" :title="loggerName">{{ loggerName }}</span>
                                        <div class="d-flex align-items-center gap-1 flex-shrink-0">
                                            <span class="badge" :class="levelBadgeClass(lvl)">{{ lvl }}</span>
                                            <button v-if="!readOnly" type="button" class="btn btn-sm btn-link text-muted p-1 lh-1 text-decoration-none"
                                                    title="Remove rule" @click="removeGroupRule(grp.groupName, loggerName)">
                                                <i class="bi bi-x-lg" style="font-size: 0.75rem;"></i>
                                            </button>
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
