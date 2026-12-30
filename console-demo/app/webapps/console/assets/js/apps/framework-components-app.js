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
import { stringifyApon, renderComponentSpecHtml } from '@console/apps/components/spec-renderers.js';

export const meta = {
    title: 'Framework Components',
    group: 'framework-menu',
    groupLabel: 'Framework',
    style: 'components-page'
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

            const componentsData = ref({});
            const currentComponentKey = ref(null);
            const loading = ref(true);
            const errorMessage = ref('');
            const refreshing = ref(false);
            const refreshingComponent = ref(false);

            const filterText = ref('');
            const propFilter = ref('');
            const isRawMode = ref(false);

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
                    url.pathname = `${basePath}/framework/components/${encodeURIComponent(context)}`;
                }
                window.history.replaceState(window.history.state || {}, '', url);
            };

            const filteredComponents = computed(() => {
                const data = componentsData.value || {};
                const query = filterText.value.trim().toLowerCase();
                const list = [];

                for (const [key, comp] of Object.entries(data)) {
                    const displayName = comp.displayName || key;
                    const category = comp.category || 'Component';
                    if (!query || `${displayName} ${category}`.toLowerCase().includes(query)) {
                        list.push({ key, comp });
                    }
                }
                return list;
            });

            const currentComponent = computed(() => {
                if (!currentComponentKey.value) return null;
                return componentsData.value[currentComponentKey.value] || null;
            });

            const rawAponText = computed(() => {
                if (!currentComponent.value) return '';
                return stringifyApon(currentComponent.value);
            });

            const rawAponHtml = computed(() => {
                if (!rawAponText.value) return '';
                return formatApon(rawAponText.value);
            });

            const specHtml = computed(() => {
                if (!currentComponent.value || currentComponentKey.value === 'environment') {
                    return '';
                }
                return renderComponentSpecHtml(currentComponentKey.value, currentComponent.value, formatApon);
            });

            const environmentSpec = computed(() => {
                if (currentComponentKey.value !== 'environment' || !currentComponent.value) {
                    return null;
                }
                const items = currentComponent.value.items || [];
                const props = currentComponent.value.properties || {};
                const first = items[0] || {};
                const appProps = props.properties || first.properties || {};

                return {
                    activeProfiles: props.activeProfiles || first.activeProfiles || [],
                    defaultProfiles: props.defaultProfiles || first.defaultProfiles || [],
                    systemSummary: props.systemSummary || first.systemSummary || {},
                    appPropsEntries: Object.entries(appProps),
                    totalPropsCount: Object.keys(appProps).length
                };
            });

            const filteredEnvProps = computed(() => {
                if (!environmentSpec.value) return [];
                const q = propFilter.value.trim().toLowerCase();
                if (!q) return environmentSpec.value.appPropsEntries;
                return environmentSpec.value.appPropsEntries.filter(([k, v]) =>
                    `${k} ${v}`.toLowerCase().includes(q)
                );
            });

            const selectComponent = (key) => {
                currentComponentKey.value = key;
                propFilter.value = '';
            };

            const loadComponentsData = async (group, context, forceRefresh = false, keepList = false) => {
                setStatus('LOADING...', 'bg-warning');
                if (!keepList) {
                    loading.value = true;
                }
                errorMessage.value = '';

                const params = new URLSearchParams({
                    group: group || '',
                    contextName: context || '',
                    refresh: forceRefresh ? 'true' : 'false'
                });

                try {
                    const response = await fetch(`${basePath}/framework/components/data?${params.toString()}`);
                    const data = await response.json();

                    if (response.ok && data.componentsData) {
                        componentsData.value = data.componentsData;
                        const keys = Object.keys(data.componentsData);
                        if (keys.length === 0) {
                            currentComponentKey.value = null;
                        } else if (!currentComponentKey.value || !data.componentsData[currentComponentKey.value]) {
                            currentComponentKey.value = keys[0];
                        }
                        setStatus('READY', 'bg-success');
                    } else if (data.error) {
                        componentsData.value = {};
                        currentComponentKey.value = null;
                        errorMessage.value = data.error.message || data.error || 'Error loading data';
                        setStatus('ERROR', 'bg-danger');
                    } else {
                        componentsData.value = {};
                        currentComponentKey.value = null;
                        errorMessage.value = 'Failed to load components data.';
                        setStatus('ERROR', 'bg-danger');
                    }
                } catch (err) {
                    componentsData.value = {};
                    currentComponentKey.value = null;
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
                    const response = await fetch(`${basePath}/framework/components/contexts?${params.toString()}`);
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
                        await loadComponentsData(group, currentContext.value, false);
                    } else {
                        componentsData.value = {};
                        currentComponentKey.value = null;
                        loading.value = false;
                        setStatus('NO CONTEXTS', 'bg-secondary');
                    }
                } catch (err) {
                    componentsData.value = {};
                    currentComponentKey.value = null;
                    errorMessage.value = err?.message || 'Failed to query contexts.';
                    loading.value = false;
                    setStatus('ERROR', 'bg-danger');
                }
            };

            const selectContext = (name) => {
                if (!name || name === currentContext.value) return;
                currentContext.value = name;
                updateUrl(selectedGroup.value, name);
                loadComponentsData(selectedGroup.value, name, false);
            };

            const refreshData = async () => {
                if (refreshing.value) return;
                refreshing.value = true;
                await loadComponentsData(selectedGroup.value, currentContext.value, true);
                setTimeout(() => {
                    refreshing.value = false;
                }, 400);
            };

            const refreshCurrentComponent = async () => {
                if (refreshingComponent.value) return;
                refreshingComponent.value = true;
                await loadComponentsData(selectedGroup.value, currentContext.value, true, true);
                setTimeout(() => {
                    refreshingComponent.value = false;
                }, 400);
            };

            const toggleRawMode = () => {
                isRawMode.value = !isRawMode.value;
            };

            const copyRawApon = () => {
                if (rawAponText.value) {
                    copy(rawAponText.value);
                }
            };

            onMounted(async () => {
                let initial = readSsrInitialState();
                if (!initial) {
                    const params = new URLSearchParams();
                    if (selectedGroup.value) params.set('group', selectedGroup.value);
                    if (currentContext.value) params.set('contextName', currentContext.value);
                    const queryStr = params.toString();
                    const res = await fetch(`${basePath}/framework/components/init${queryStr ? '?' + queryStr : ''}`);
                    if (!res.ok) {
                        loading.value = false;
                        errorMessage.value = 'Failed to initialize components viewer.';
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
                    await loadComponentsData(selectedGroup.value, currentContext.value, false);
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
                componentsData,
                currentComponentKey,
                currentComponent,
                loading,
                errorMessage,
                refreshing,
                refreshingComponent,
                filterText,
                propFilter,
                isRawMode,
                status,
                copied,
                filteredComponents,
                rawAponHtml,
                specHtml,
                environmentSpec,
                filteredEnvProps,
                selectComponent,
                onGroupChange,
                selectContext,
                refreshData,
                refreshCurrentComponent,
                toggleRawMode,
                copyRawApon
            };
        },
        template: `
            <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-3 mb-3">
                <div class="d-flex justify-content-between align-items-start">
                    <div>
                        <div class="d-flex align-items-center gap-2 mb-1">
                            <h3 class="fw-bold mb-0"><i class="bi bi-layers me-2"></i> Framework Components</h3>
                        </div>
                        <p class="text-muted mb-0 small">Inspect runtime components, environments, and bean specifications across contexts</p>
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
                        <button id="btn-refresh" type="button" class="btn btn-sm btn-outline-secondary" title="Refresh Components Data" @click="refreshData">
                            <i class="bi bi-arrow-clockwise" :class="{ spin: refreshing }"></i>
                            <span class="d-sm-none ms-1">Refresh</span>
                        </button>
                    </div>
                    <div class="col text-end">
                        <span id="group-status" class="badge status-pill" :class="status.badgeClass">{{ status.text }}</span>
                    </div>
                </div>
            </div>

            <div class="components-tabs mb-3">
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

            <div class="row components-container gx-3">
                <div class="col-md-4 left-panel mb-3 mb-md-0">
                    <div class="card h-100 border shadow-sm overflow-hidden">
                        <div class="p-2 border-bottom">
                            <div class="input-group input-group-sm">
                                <span class="input-group-text bg-transparent border-end-0"><i class="bi bi-search"></i></span>
                                <input type="text" v-model="filterText" id="component-filter" class="form-control border-start-0" placeholder="Filter components..."/>
                            </div>
                        </div>
                        <div class="scrollable-pane p-0" id="components-list">
                            <div v-if="loading" class="text-center p-5 text-muted">
                                <div class="spinner-border spinner-border-sm me-2" role="status"></div>
                                Loading components...
                            </div>
                            <div v-else-if="errorMessage" class="p-3 text-danger">
                                <i class="bi bi-exclamation-octagon-fill me-1"></i> {{ errorMessage }}
                            </div>
                            <div v-else-if="Object.keys(componentsData).length === 0" class="p-3 text-muted">
                                No components found in this context.
                            </div>
                            <template v-else>
                                <div v-if="filteredComponents.length === 0" class="p-3 text-muted text-center">
                                    <i class="bi bi-search me-1"></i>No matching components
                                </div>
                                <div v-else class="list-group list-group-flush">
                                    <div v-for="item in filteredComponents"
                                         :key="item.key"
                                         class="list-group-item component-item"
                                         :class="{ active: currentComponentKey === item.key }"
                                         @click="selectComponent(item.key)">
                                        <i class="bi me-2 text-primary fs-5" :class="item.comp.icon || 'bi-gear'"></i>
                                        <div>
                                            <div class="fw-bold">{{ item.comp.displayName || item.key }}</div>
                                            <div class="small text-muted">{{ item.comp.category || 'Component' }}</div>
                                        </div>
                                        <span v-if="item.comp.itemCount > 1"
                                              class="badge rounded-pill bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle ms-auto small">
                                            {{ item.comp.itemCount }}
                                        </span>
                                    </div>
                                </div>
                            </template>
                        </div>
                    </div>
                </div>

                <div class="col-md-8 right-panel">
                    <div class="card border shadow-sm mb-3 flex-shrink-0">
                        <div class="card-body py-2 px-3 d-flex flex-wrap justify-content-between align-items-center gap-2">
                            <div class="d-flex align-items-center text-truncate me-auto">
                                <i id="details-icon" class="bi me-2 text-primary flex-shrink-0" :class="currentComponent?.icon || 'bi-layers'"></i>
                                <span class="fw-bold small text-truncate" id="details-title">
                                    {{ currentComponent ? (currentComponent.displayName || currentComponentKey) : 'Component Specification' }}
                                </span>
                                <span id="details-category" class="badge rounded-pill bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle ms-2 small flex-shrink-0">
                                    {{ currentComponent ? (currentComponent.category || 'Component') : 'Category' }}
                                </span>
                            </div>
                            <div class="d-flex align-items-center gap-1 ms-auto flex-shrink-0">
                                <button v-if="currentComponent?.refreshable"
                                        class="btn btn-sm btn-outline-secondary"
                                        id="refresh-component-btn"
                                        type="button"
                                        title="Refresh component data"
                                        :disabled="refreshingComponent"
                                        @click="refreshCurrentComponent">
                                    <i class="bi bi-arrow-clockwise me-1" :class="{ spin: refreshingComponent }"></i><span class="d-none d-sm-inline">Refresh</span>
                                </button>
                                <div class="btn-group btn-group-sm">
                                    <button class="btn"
                                            id="toggle-raw-btn"
                                            type="button"
                                            :class="isRawMode ? 'active btn-primary' : 'btn-outline-secondary'"
                                            title="Toggle Raw APON View"
                                            @click="toggleRawMode">
                                        <i class="bi bi-code-slash me-1"></i><span class="d-none d-sm-inline">Raw Data (APON)</span><span class="d-sm-none">APON</span>
                                    </button>
                                    <button class="btn btn-outline-secondary"
                                            id="copy-btn"
                                            type="button"
                                            title="Copy to clipboard"
                                            :disabled="!currentComponent"
                                            @click="copyRawApon">
                                        <i class="bi" :class="copied ? 'bi-check-lg text-success' : 'bi-clipboard'"></i>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="scrollable-pane">
                        <template v-if="!isRawMode">
                            <div id="spec-view">
                                <div v-if="!currentComponent" class="card shadow-sm p-4 text-center text-muted">
                                    {{ Object.keys(componentsData).length === 0 && !loading ? 'No components available.' : 'Select a component from the left panel to inspect its specifications.' }}
                                </div>

                                <template v-else-if="environmentSpec">
                                    <div class="spec-card shadow-sm">
                                        <div class="spec-card-header">
                                            <span><i class="bi bi-gear-wide-connected me-2"></i>Environment Profiles &amp; System Summary</span>
                                        </div>
                                        <div class="spec-card-body">
                                            <div class="row g-3 mb-3">
                                                <div class="col-md-6">
                                                    <div class="spec-label">Active Profiles</div>
                                                    <div class="mt-1">
                                                        <span v-if="environmentSpec.activeProfiles.length === 0" class="text-muted small">None</span>
                                                        <span v-for="p in environmentSpec.activeProfiles"
                                                              :key="p"
                                                              class="badge bg-success-subtle text-success-emphasis border border-success-subtle me-1">
                                                            {{ p }}
                                                        </span>
                                                    </div>
                                                </div>
                                                <div class="col-md-6">
                                                    <div class="spec-label">Default Profiles</div>
                                                    <div class="mt-1">
                                                        <span v-if="environmentSpec.defaultProfiles.length === 0" class="text-muted small">None</span>
                                                        <span v-for="p in environmentSpec.defaultProfiles"
                                                              :key="p"
                                                              class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle me-1">
                                                            {{ p }}
                                                        </span>
                                                    </div>
                                                </div>
                                            </div>
                                            <div class="p-3 bg-body-tertiary rounded border">
                                                <div class="fw-bold small mb-2 text-uppercase text-muted">JVM &amp; Platform Specifications</div>
                                                <div class="spec-grid">
                                                    <div v-for="(val, key) in environmentSpec.systemSummary" :key="key">
                                                        <div class="spec-label">{{ key }}</div>
                                                        <div class="spec-value spec-value-code small">{{ val || '' }}</div>
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>

                                    <div class="spec-card shadow-sm">
                                        <div class="spec-card-header d-flex justify-content-between align-items-center">
                                            <span><i class="bi bi-card-list me-2"></i>Application Properties ({{ environmentSpec.totalPropsCount }})</span>
                                            <input type="text" v-model="propFilter" id="prop-filter" class="form-control form-control-sm w-auto" placeholder="Filter property key/value..."/>
                                        </div>
                                        <div class="spec-card-body p-0">
                                            <div class="table-responsive" style="max-height: 400px; overflow-y: auto;">
                                                <table class="table table-hover table-striped table-sm mb-0">
                                                    <thead class="sticky-top">
                                                        <tr>
                                                            <th>Property Key</th>
                                                            <th>Configured Value</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        <tr v-if="environmentSpec.totalPropsCount === 0">
                                                            <td colspan="2" class="text-muted text-center py-3">No application properties configured</td>
                                                        </tr>
                                                        <tr v-else-if="filteredEnvProps.length === 0">
                                                            <td colspan="2" class="text-muted text-center py-3"><i class="bi bi-search me-1"></i>No matching properties</td>
                                                        </tr>
                                                        <tr v-else v-for="[k, v] in filteredEnvProps" :key="k">
                                                            <td class="spec-value-code small fw-bold">{{ k }}</td>
                                                            <td class="spec-value-code small" :class="v === '********' ? 'text-danger' : 'text-primary'">{{ v }}</td>
                                                        </tr>
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>
                                    </div>
                                </template>

                                <div v-else v-html="specHtml"></div>
                            </div>
                        </template>

                        <div v-else id="raw-view-pane" class="card h-100 shadow-sm">
                            <pre id="raw-view" class="card-body m-0 overflow-auto" style="white-space: pre; font-size: 0.875rem;" v-html="rawAponHtml"></pre>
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
