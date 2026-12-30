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
import { useClipboard } from '@console/composables/useClipboard.js';
import { useAponFormatter } from '@console/composables/useAponFormatter.js';

export const meta = {
    title: 'Framework Anatomy',
    group: 'framework-menu',
    groupLabel: 'Framework',
    style: 'anatomy-page'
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

export function mount(container, routeContext) {
    const basePath = routeContext.basePath || '';

    const app = createApp({
        setup() {
            const { copied, copy } = useClipboard();
            const { formatApon } = useAponFormatter();

            const groups = ref([]);
            const myGroupId = ref('');
            const selectedGroup = ref(routeContext.query?.group || '');
            const allContextNames = ref([]);
            const currentContext = ref(routeContext.params?.contextName || '');

            const anatomyData = ref({});
            const loading = ref(true);
            const errorMessage = ref('');
            const refreshing = ref(false);
            const filterText = ref('');
            const expandedCategories = ref({});
            const selectedRule = ref(null);

            const status = ref({
                text: 'READY',
                badgeClass: 'bg-success'
            });

            const setStatus = (text, badgeClass) => {
                status.value = { text, badgeClass };
            };

            const updateUrl = (group, context) => {
                const url = new URL(window.location.href);
                if (group) {
                    url.searchParams.set('group', group);
                } else {
                    url.searchParams.delete('group');
                }
                if (context) {
                    url.pathname = `${basePath}/framework/anatomy/${encodeURIComponent(context)}`;
                }
                window.history.replaceState(window.history.state || {}, '', url);
            };

            const getRuleName = (rule) => {
                return rule.name || rule.id || rule.className || 'Unnamed Item';
            };

            const selectRule = (rule) => {
                if (!rule) {
                    selectedRule.value = null;
                    return;
                }
                selectedRule.value = {
                    name: getRuleName(rule),
                    apon: rule.apon || ''
                };
            };

            const toggleCategory = (categoryKey) => {
                expandedCategories.value[categoryKey] = !expandedCategories.value[categoryKey];
            };

            const isCategoryExpanded = (categoryKey) => {
                if (filterText.value.trim() !== '') {
                    return true;
                }
                return !!expandedCategories.value[categoryKey];
            };

            const filteredCategories = computed(() => {
                const data = anatomyData.value || {};
                const query = filterText.value.trim().toLowerCase();
                const entries = [];

                for (const [categoryKey, rules] of Object.entries(data)) {
                    const ruleList = Array.isArray(rules) ? rules : [];
                    if (!query) {
                        entries.push({ key: categoryKey, rules: ruleList });
                    } else {
                        const matched = ruleList.filter((rule) =>
                            getRuleName(rule).toLowerCase().includes(query)
                        );
                        if (matched.length > 0) {
                            entries.push({ key: categoryKey, rules: matched });
                        }
                    }
                }
                return entries;
            });

            const formattedDetailsHtml = computed(() => {
                if (!selectedRule.value) return '';
                return formatApon(selectedRule.value.apon);
            });

            const loadAnatomyData = async (group, context, forceRefresh = false) => {
                loading.value = true;
                errorMessage.value = '';
                selectedRule.value = null;
                setStatus('LOADING...', 'bg-warning');

                const params = new URLSearchParams({
                    group: group || '',
                    contextName: context || '',
                    refresh: forceRefresh ? 'true' : 'false'
                });

                try {
                    const response = await fetch(`${basePath}/framework/anatomy/data?${params.toString()}`);
                    const data = await response.json();

                    if (response.ok && data.anatomyData) {
                        anatomyData.value = data.anatomyData;
                        const keys = Object.keys(data.anatomyData);
                        const nextExpanded = {};
                        let firstRule = null;

                        keys.forEach((key, idx) => {
                            nextExpanded[key] = idx === 0;
                            if (!firstRule && Array.isArray(data.anatomyData[key]) && data.anatomyData[key].length > 0) {
                                firstRule = data.anatomyData[key][0];
                            }
                        });

                        expandedCategories.value = nextExpanded;
                        selectRule(firstRule);
                        setStatus('READY', 'bg-success');
                    } else if (data.error) {
                        anatomyData.value = {};
                        errorMessage.value = data.error.message || data.error || 'Error loading data';
                        setStatus('ERROR', 'bg-danger');
                    } else {
                        anatomyData.value = {};
                        errorMessage.value = 'Failed to load anatomy data.';
                        setStatus('ERROR', 'bg-danger');
                    }
                } catch (err) {
                    anatomyData.value = {};
                    errorMessage.value = err?.message || 'Server error occurred.';
                    setStatus('FAILED', 'bg-danger');
                } finally {
                    loading.value = false;
                }
            };

            const onGroupChange = async () => {
                const group = selectedGroup.value;
                loading.value = true;
                errorMessage.value = '';
                setStatus('FETCHING CONTEXTS...', 'bg-warning');

                const params = new URLSearchParams({ group: group || '' });
                try {
                    const response = await fetch(`${basePath}/framework/anatomy/contexts?${params.toString()}`);
                    const res = await response.json();
                    if (!response.ok && res.error) {
                        throw new Error(res.error.message || res.error);
                    }

                    const contextNames = res.allContextNames || [];
                    allContextNames.value = contextNames;

                    if (contextNames.length > 0) {
                        if (!contextNames.includes(currentContext.value)) {
                            currentContext.value = contextNames[0];
                        }
                    } else {
                        currentContext.value = '';
                    }

                    updateUrl(group, currentContext.value);

                    if (currentContext.value) {
                        await loadAnatomyData(group, currentContext.value, false);
                    } else {
                        anatomyData.value = {};
                        selectedRule.value = null;
                        loading.value = false;
                        setStatus('NO CONTEXTS', 'bg-secondary');
                    }
                } catch (err) {
                    anatomyData.value = {};
                    errorMessage.value = err?.message || 'Failed to query contexts.';
                    loading.value = false;
                    setStatus('ERROR', 'bg-danger');
                }
            };

            const selectContext = (name) => {
                if (!name || name === currentContext.value) return;
                currentContext.value = name;
                updateUrl(selectedGroup.value, name);
                loadAnatomyData(selectedGroup.value, name, false);
            };

            const refreshData = async () => {
                if (refreshing.value) return;
                refreshing.value = true;
                await loadAnatomyData(selectedGroup.value, currentContext.value, true);
                setTimeout(() => {
                    refreshing.value = false;
                }, 400);
            };

            const copyDetails = () => {
                if (selectedRule.value?.apon) {
                    copy(selectedRule.value.apon);
                }
            };

            onMounted(async () => {
                let initial = readSsrInitialState();
                if (!initial) {
                    const params = new URLSearchParams();
                    if (selectedGroup.value) params.set('group', selectedGroup.value);
                    if (currentContext.value) params.set('contextName', currentContext.value);
                    const queryStr = params.toString();
                    const res = await fetch(`${basePath}/framework/anatomy/init${queryStr ? '?' + queryStr : ''}`);
                    if (!res.ok) {
                        loading.value = false;
                        errorMessage.value = 'Failed to initialize anatomy viewer.';
                        setStatus('ERROR', 'bg-danger');
                        return;
                    }
                    initial = await res.json();
                }

                groups.value = initial.groups || [];
                myGroupId.value = initial.myGroupId || '';
                selectedGroup.value = initial.selectedGroup || '';
                allContextNames.value = initial.allContextNames || [];
                currentContext.value = initial.contextName || '';

                if (currentContext.value) {
                    await loadAnatomyData(selectedGroup.value, currentContext.value, false);
                } else {
                    loading.value = false;
                    setStatus('NO CONTEXTS', 'bg-secondary');
                }
            });

            return {
                groups,
                myGroupId,
                selectedGroup,
                allContextNames,
                currentContext,
                anatomyData,
                loading,
                errorMessage,
                refreshing,
                filterText,
                selectedRule,
                status,
                copied,
                filteredCategories,
                formattedDetailsHtml,
                getRuleName,
                isCategoryExpanded,
                toggleCategory,
                selectRule,
                onGroupChange,
                selectContext,
                refreshData,
                copyDetails
            };
        },
        template: `
            <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-3 mb-3">
                <div class="d-flex justify-content-between align-items-start">
                    <div>
                        <div class="d-flex align-items-center gap-2 mb-1">
                            <h3 class="fw-bold mb-0"><i class="bi bi-diagram-3 me-2"></i> Framework Anatomy</h3>
                        </div>
                        <p class="text-muted mb-0 small">Inspect Aspectran context rules, beans, translets, and configuration anatomy</p>
                    </div>
                </div>
            </div>

            <div v-if="groups.length > 0" class="card target-selector">
                <div class="row align-items-center g-2">
                    <div class="col-12 col-sm-auto">
                        <label for="target-group" class="fw-bold small text-muted text-uppercase mb-0">Target Group</label>
                    </div>
                    <div class="col-12 col-sm-auto">
                        <select id="target-group" v-model="selectedGroup" @change="onGroupChange" class="form-select form-select-sm" style="min-width: 220px;">
                            <option value="">
                                Local Node <template v-if="myGroupId">({{ myGroupId }})</template>
                            </option>
                            <option v-for="g in groups"
                                    :key="g.name"
                                    :value="g.name"
                                    :class="{ 'text-secondary': !g.hasCommandManager }">
                                {{ g.name }} ({{ g.nodeCount }} {{ g.nodeCount === 1 ? 'Node' : 'Nodes' }}){{ !g.hasCommandManager ? ' [NO COMMAND MANAGER]' : '' }}
                            </option>
                        </select>
                    </div>
                    <div class="col-auto">
                        <button id="btn-refresh" type="button" class="btn btn-sm btn-outline-secondary" title="Refresh Anatomy Data" @click="refreshData">
                            <i class="bi bi-arrow-clockwise" :class="{ spin: refreshing }"></i>
                            <span class="d-sm-none ms-1">Refresh</span>
                        </button>
                    </div>
                    <div class="col text-end">
                        <span id="group-status" class="badge status-pill" :class="status.badgeClass">{{ status.text }}</span>
                    </div>
                </div>
            </div>

            <div class="anatomy-tabs mb-3">
                <ul class="nav nav-btn-tabs" id="context-tabs">
                    <li v-if="allContextNames.length === 0 && !loading" class="nav-item">
                        <span class="nav-link disabled text-muted">No contexts</span>
                    </li>
                    <li v-for="name in allContextNames" :key="name" class="nav-item">
                        <a class="nav-link context-tab"
                           href="javascript:void(0)"
                           :class="{ active: currentContext === name }"
                           @click.prevent="selectContext(name)">
                            <i class="bi bi-pc-display-horizontal me-1"></i>
                            <span>{{ name }}</span>
                        </a>
                    </li>
                </ul>
            </div>

            <div class="row anatomy-container gx-3">
                <div class="col-md-4 left-panel mb-3 mb-md-0">
                    <div class="card h-100 border shadow-sm overflow-hidden">
                        <div class="p-2 border-bottom">
                            <div class="input-group input-group-sm">
                                <span class="input-group-text bg-transparent border-end-0"><i class="bi bi-search"></i></span>
                                <input type="text" v-model="filterText" id="rule-filter" class="form-control border-start-0" placeholder="Filter items..."/>
                            </div>
                        </div>
                        <div class="scrollable-pane p-0" id="component-tree">
                            <div v-if="loading" class="text-center p-5 text-muted">
                                <div class="spinner-border spinner-border-sm me-2" role="status"></div>
                                Loading anatomy data...
                            </div>
                            <div v-else-if="errorMessage" class="p-3 text-danger">
                                <i class="bi bi-exclamation-octagon-fill me-1"></i> {{ errorMessage }}
                            </div>
                            <div v-else-if="Object.keys(anatomyData).length === 0" class="p-3 text-muted">
                                No rules or configurations found in this context.
                            </div>
                            <div v-else-if="filteredCategories.length === 0" class="p-3 text-muted small">
                                No matching items found.
                            </div>
                            <template v-else>
                                <template v-for="cat in filteredCategories" :key="cat.key">
                                    <div class="component-header"
                                         :class="{ collapsed: !isCategoryExpanded(cat.key) }"
                                         @click="toggleCategory(cat.key)">
                                        <span>{{ cat.key }}</span>
                                        <span class="badge rounded-pill bg-secondary small">{{ cat.rules.length }}</span>
                                    </div>
                                    <div v-show="isCategoryExpanded(cat.key)" class="list-group list-group-flush border-bottom">
                                        <div v-if="cat.rules.length === 0" class="list-group-item text-muted small px-3">
                                            No items defined.
                                        </div>
                                        <div v-for="(rule, idx) in cat.rules"
                                             :key="getRuleName(rule) + '-' + idx"
                                             class="list-group-item rule-item"
                                             :class="{ active: selectedRule && selectedRule.name === getRuleName(rule) && selectedRule.apon === (rule.apon || '') }"
                                             @click="selectRule(rule)">
                                            {{ getRuleName(rule) }}
                                        </div>
                                    </div>
                                </template>
                            </template>
                        </div>
                    </div>
                </div>
                <div class="col-md-8 right-panel">
                    <div class="card h-100 border shadow-sm overflow-hidden">
                        <div class="card-header bg-body-tertiary py-2 d-flex justify-content-between align-items-center">
                            <span class="fw-bold small" id="details-title">
                                {{ selectedRule ? selectedRule.name + ' (APON)' : 'Details (APON)' }}
                            </span>
                            <button class="btn btn-sm btn-outline-secondary border-0"
                                    id="copy-btn"
                                    type="button"
                                    title="Copy to clipboard"
                                    :disabled="!selectedRule"
                                    @click="copyDetails">
                                <i class="bi" :class="copied ? 'bi-check-lg text-success' : 'bi-clipboard'"></i>
                            </button>
                        </div>
                        <pre v-if="selectedRule" id="details-content" class="card-body scrollable-pane text-body" v-html="formattedDetailsHtml"></pre>
                        <pre v-else id="details-content" class="card-body scrollable-pane text-body">Select an item from the left panel to see details.</pre>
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
