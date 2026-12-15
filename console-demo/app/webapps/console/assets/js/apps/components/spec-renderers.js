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

export function escapeHtml(str) {
    if (str == null) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function formatDuration(val) {
    if (!val) return 'Default';
    if (typeof val === 'string' && val.startsWith('PT')) {
        return val.substring(2).toLowerCase();
    }
    return val;
}

export function stringifyApon(obj) {
    if (typeof APON !== 'undefined' && typeof APON.stringify === 'function') {
        try {
            return APON.stringify(obj, { indent: '  ', style: 'PRETTY' });
        } catch (e) {
            console.warn('Failed to stringify to APON:', e);
        }
    }
    return JSON.stringify(obj, null, 2);
}

function renderBadges(arr, colorClass, emptyText = 'None') {
    if (!arr || arr.length === 0) return `<span class="text-muted small">${emptyText}</span>`;
    return arr.map((item) => `<span class="badge border ${colorClass} me-1 mb-1">${escapeHtml(item)}</span>`).join('');
}

function renderEmptyCard(message) {
    return `<div class="card border shadow-sm p-4 text-center text-muted">${escapeHtml(message)}</div>`;
}

function renderDataSourceView(items) {
    if (items.length === 0) return renderEmptyCard('No DataSources defined.');
    return items.map((ds) => `
        <div class="spec-card shadow-sm">
            <div class="spec-card-header">
                <span><i class="bi bi-database me-2"></i>${escapeHtml(ds.beanName || 'DataSource')}</span>
                <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(ds.simpleClassName || '')}</span>
            </div>
            <div class="spec-card-body">
                <div class="mb-3">
                    <div class="spec-label">JDBC URL</div>
                    <div class="spec-value spec-value-code text-primary">${escapeHtml(ds.jdbcUrl || 'N/A')}</div>
                </div>
                <div class="spec-grid mb-3">
                    <div>
                        <div class="spec-label">Driver Class</div>
                        <div class="spec-value spec-value-code small">${escapeHtml(ds.driverClassName || 'N/A')}</div>
                    </div>
                    <div>
                        <div class="spec-label">Username</div>
                        <div class="spec-value">${escapeHtml(ds.username || 'N/A')}</div>
                    </div>
                    <div>
                        <div class="spec-label">Pool Name</div>
                        <div class="spec-value">${escapeHtml(ds.poolName || 'N/A')}</div>
                    </div>
                    <div>
                        <div class="spec-label">Transaction Isolation</div>
                        <div class="spec-value">${escapeHtml(ds.transactionIsolation || 'DEFAULT')}</div>
                    </div>
                </div>
                <div class="p-3 bg-body-tertiary rounded mb-3 border">
                    <div class="fw-bold small mb-2 text-uppercase text-muted">Pool Capacity Specifications</div>
                    <div class="row g-2">
                        <div class="col-6 col-sm-3">
                            <div class="spec-label">Max Pool Size</div>
                            <div class="spec-value fs-5 text-success">${ds.maximumPoolSize ?? 'N/A'}</div>
                        </div>
                        <div class="col-6 col-sm-3">
                            <div class="spec-label">Min Idle</div>
                            <div class="spec-value fs-5">${ds.minimumIdle ?? 'N/A'}</div>
                        </div>
                        <div class="col-6 col-sm-3">
                            <div class="spec-label">Connection Timeout</div>
                            <div class="spec-value">${ds.connectionTimeout != null ? ds.connectionTimeout + ' ms' : 'N/A'}</div>
                        </div>
                        <div class="col-6 col-sm-3">
                            <div class="spec-label">Max Lifetime</div>
                            <div class="spec-value">${ds.maxLifetime != null ? ds.maxLifetime + ' ms' : 'N/A'}</div>
                        </div>
                    </div>
                </div>
                <div class="d-flex gap-2">
                    <span class="badge ${ds.autoCommit ? 'bg-success-subtle text-success-emphasis border border-success-subtle' : 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle'}">Auto-Commit: ${ds.autoCommit ? 'ON' : 'OFF'}</span>
                    <span class="badge ${ds.readOnly ? 'bg-warning-subtle text-warning-emphasis border border-warning-subtle' : 'bg-body-secondary text-body-secondary border'}">Read-Only: ${ds.readOnly ? 'YES' : 'NO'}</span>
                </div>
            </div>
        </div>
    `).join('');
}

function renderExecutorView(items) {
    if (items.length === 0) return renderEmptyCard('No Task Executors defined.');
    return items.map((exec) => `
        <div class="spec-card shadow-sm">
            <div class="spec-card-header">
                <span><i class="bi bi-cpu me-2"></i>${escapeHtml(exec.beanName || 'TaskExecutor')}</span>
                <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(exec.simpleClassName || '')}</span>
            </div>
            <div class="spec-card-body">
                <div class="p-3 bg-body-tertiary rounded mb-3 border">
                    <div class="fw-bold small mb-2 text-uppercase text-muted">Thread Pool Specifications</div>
                    <div class="row g-2">
                        <div class="col-6 col-sm-3">
                            <div class="spec-label">Core Pool Size</div>
                            <div class="spec-value fs-4 text-primary">${exec.corePoolSize ?? 'N/A'}</div>
                        </div>
                        <div class="col-6 col-sm-3">
                            <div class="spec-label">Max Pool Size</div>
                            <div class="spec-value fs-4 text-info">${exec.maxPoolSize ?? 'N/A'}</div>
                        </div>
                        <div class="col-6 col-sm-3">
                            <div class="spec-label">Queue Capacity</div>
                            <div class="spec-value fs-4">${exec.queueCapacity ?? 'N/A'}</div>
                        </div>
                        <div class="col-6 col-sm-3">
                            <div class="spec-label">Keep-Alive (s)</div>
                            <div class="spec-value fs-4">${exec.keepAliveSeconds != null ? exec.keepAliveSeconds + 's' : 'N/A'}</div>
                        </div>
                    </div>
                </div>
                <div class="spec-grid mb-3">
                    <div>
                        <div class="spec-label">Queue Type</div>
                        <div class="spec-value spec-value-code">${escapeHtml(exec.queueType || 'Standard Blocking Queue')}</div>
                    </div>
                    <div>
                        <div class="spec-label">Thread Name Prefix</div>
                        <div class="spec-value spec-value-code text-muted">${escapeHtml(exec.threadNamePrefix || '(none)')}</div>
                    </div>
                    <div>
                        <div class="spec-label">Rejection Policy</div>
                        <div class="spec-value">${escapeHtml(exec.rejectionPolicy || 'AbortPolicy')}</div>
                    </div>
                    <div>
                        <div class="spec-label">Allow Core Thread Timeout</div>
                        <div class="spec-value">${exec.allowCoreThreadTimeOut ? 'Yes' : 'No'}</div>
                    </div>
                </div>
            </div>
        </div>
    `).join('');
}

function renderMultipartView(items) {
    if (items.length === 0) return renderEmptyCard('No Multipart Parser configured.');
    return items.map((mp) => {
        const allowed = mp.allowedFileExtensions ? (Array.isArray(mp.allowedFileExtensions) ? mp.allowedFileExtensions : [mp.allowedFileExtensions]) : [];
        const denied = mp.deniedFileExtensions ? (Array.isArray(mp.deniedFileExtensions) ? mp.deniedFileExtensions : [mp.deniedFileExtensions]) : [];

        const reqFormatted = mp.maxRequestSizeFormatted || (mp.maxRequestSize != null ? (mp.maxRequestSize < 0 ? 'Unlimited' : mp.maxRequestSize + ' B') : 'Unlimited');
        const reqSub = (mp.maxRequestSize != null && mp.maxRequestSize >= 0) ? '(' + Number(mp.maxRequestSize).toLocaleString() + ' bytes)' : (mp.maxRequestSize != null && mp.maxRequestSize < 0 ? '(No size limit)' : '');

        const fileFormatted = mp.maxFileSizeFormatted || (mp.maxFileSize != null ? (mp.maxFileSize < 0 ? 'Unlimited' : mp.maxFileSize + ' B') : 'Unlimited');
        const fileSub = (mp.maxFileSize != null && mp.maxFileSize >= 0) ? '(' + Number(mp.maxFileSize).toLocaleString() + ' bytes)' : (mp.maxFileSize != null && mp.maxFileSize < 0 ? '(No size limit)' : '');

        const tempDirHtml = mp.tempDirectory
            ? `<span class="text-primary"><i class="bi bi-folder2-open me-2"></i>${escapeHtml(mp.tempDirectory)}</span>`
            : `<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle me-2">System Default</span><span class="text-body-secondary"><i class="bi bi-folder me-1"></i>${escapeHtml(mp.defaultTempDirectory || 'java.io.tmpdir')}</span>`;

        return `
            <div class="spec-card shadow-sm">
                <div class="spec-card-header">
                    <span><i class="bi bi-cloud-upload me-2"></i>${escapeHtml(mp.beanName || 'MultipartFormDataParser')}</span>
                    <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(mp.simpleClassName || '')}</span>
                </div>
                <div class="spec-card-body">
                    <div class="row g-3 mb-3">
                        <div class="col-md-6">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Max Request Size</div>
                                <div class="spec-value fs-4 text-primary">${escapeHtml(reqFormatted)}</div>
                                <div class="small text-muted">${escapeHtml(reqSub)}</div>
                            </div>
                        </div>
                        <div class="col-md-6">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Max File Size</div>
                                <div class="spec-value fs-4 text-info">${escapeHtml(fileFormatted)}</div>
                                <div class="small text-muted">${escapeHtml(fileSub)}</div>
                            </div>
                        </div>
                    </div>
                    <div class="mb-3">
                        <div class="spec-label">Temporary Directory</div>
                        <div class="spec-value spec-value-code p-2 bg-body-tertiary border rounded">${tempDirHtml}</div>
                    </div>
                    <div class="row g-3">
                        <div class="col-md-6">
                            <div class="spec-label mb-1">Allowed File Extensions</div>
                            <div>
                                ${renderBadges(allowed, 'bg-success-subtle text-success-emphasis border-success-subtle', 'All allowed (No restriction)')}
                            </div>
                        </div>
                        <div class="col-md-6">
                            <div class="spec-label mb-1">Denied File Extensions</div>
                            <div>
                                ${renderBadges(denied, 'bg-danger-subtle text-danger-emphasis border-danger-subtle', 'None (No blacklisted extensions)')}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function renderEventPublisherView(items, props) {
    return `
        <div class="spec-card shadow-sm">
            <div class="spec-card-header d-flex justify-content-between align-items-center">
                <span><i class="bi bi-broadcast me-2"></i>Registered Event Listeners (${items.length})</span>
                <span class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle">${props.uniqueEventTypes || 0} Event Types</span>
            </div>
            <div class="spec-card-body p-0">
                <div class="table-responsive" style="max-height: 480px; overflow-y: auto;">
                    <table class="table table-hover table-striped table-sm mb-0">
                        <thead class="sticky-top">
                            <tr>
                                <th>Event Type</th>
                                <th>Listener Method Signature</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${items.length > 0 ? items.map((item) => `
                                <tr>
                                    <td>
                                        <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle mb-1">${escapeHtml(item.eventSimpleType || '')}</span>
                                        <div class="spec-value-code small text-muted">${escapeHtml(item.eventType || '')}</div>
                                    </td>
                                    <td class="spec-value-code small">${escapeHtml(item.methodSignature || item.methodName || '')}</td>
                                </tr>
                            `).join('') : `
                                <tr>
                                    <td colspan="2" class="text-muted text-center py-3">No event listeners registered</td>
                                </tr>
                            `}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    `;
}

function renderMessageSourceView(items) {
    if (items.length === 0) return renderEmptyCard('No Message Source defined.');
    return items.map((ms) => {
        const basenames = ms.basenames || [];
        return `
            <div class="spec-card shadow-sm">
                <div class="spec-card-header">
                    <span><i class="bi bi-translate me-2"></i>${escapeHtml(ms.beanName || 'MessageSource')}</span>
                    <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(ms.simpleClassName || '')}</span>
                </div>
                <div class="spec-card-body">
                    <div class="mb-3">
                        <div class="spec-label mb-1">Registered Resource Basenames</div>
                        <div>
                            ${basenames.length > 0 ? basenames.map((b) => `<span class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle me-1 mb-1 fs-6">${escapeHtml(b)}</span>`).join('') : '<span class="text-muted">None</span>'}
                        </div>
                    </div>
                    <div class="spec-grid mb-3">
                        <div>
                            <div class="spec-label">Default Encoding</div>
                            <div class="spec-value">${escapeHtml(ms.defaultEncoding || 'UTF-8')}</div>
                        </div>
                        <div>
                            <div class="spec-label">Cache Duration (ms)</div>
                            <div class="spec-value">${ms.cacheMillis != null ? ms.cacheMillis + ' ms' : 'Forever (-1)'}</div>
                        </div>
                        <div>
                            <div class="spec-label">Fallback To System Locale</div>
                            <div class="spec-value">${ms.fallbackToSystemLocale ? 'True' : 'False'}</div>
                        </div>
                        <div>
                            <div class="spec-label">Use Code As Default Message</div>
                            <div class="spec-value">${ms.useCodeAsDefaultMessage ? 'True' : 'False'}</div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function renderApplicationAdapterView(items) {
    if (items.length === 0) return renderEmptyCard('No Application Adapter available.');
    return items.map((adapter) => {
        const attrsHtml = (adapter.attributeNames && adapter.attributeNames.length > 0)
            ? adapter.attributeNames.map((attr) =>
                `<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle me-1 mb-1 font-monospace">${escapeHtml(attr)}</span>`
            ).join('')
            : '<span class="text-muted small">No application-scoped attributes registered</span>';

        let envBadgeColor = 'primary';
        let envIcon = 'bi-cpu';
        if (adapter.environmentType === 'Web') {
            envBadgeColor = 'success';
            envIcon = 'bi-globe';
        } else if (adapter.environmentType === 'Daemon') {
            envBadgeColor = 'info';
            envIcon = 'bi-gear';
        } else if (adapter.environmentType === 'Shell') {
            envBadgeColor = 'warning';
            envIcon = 'bi-terminal';
        }

        return `
            <div class="spec-card shadow-sm">
                <div class="spec-card-header">
                    <span><i class="bi bi-window-stack me-2"></i>Application Adapter</span>
                    <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(adapter.simpleClassName || '')}</span>
                </div>
                <div class="spec-card-body">
                    <div class="spec-grid mb-3">
                        <div>
                            <div class="spec-label">Execution Environment</div>
                            <div class="spec-value">
                                <span class="badge bg-${envBadgeColor}-subtle text-${envBadgeColor}-emphasis border border-${envBadgeColor}-subtle me-1">
                                    <i class="bi ${envIcon} me-1"></i>${escapeHtml(adapter.environmentType || 'Standard')}
                                </span>
                                <span class="text-body-secondary small">${escapeHtml(adapter.environmentDescription || '')}</span>
                            </div>
                        </div>
                        <div>
                            <div class="spec-label">Root Context Service</div>
                            <div class="spec-value spec-value-code small">
                                <span class="text-primary fw-semibold">${escapeHtml(adapter.serviceName || '(Root)')}</span>
                            </div>
                        </div>
                    </div>
                    <div class="spec-grid mb-3">
                        <div>
                            <div class="spec-label">Adapter Class</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(adapter.className || '')}</div>
                        </div>
                        <div>
                            <div class="spec-label">Attributes Count</div>
                            <div class="spec-value"><span class="badge bg-info-subtle text-info-emphasis border border-info-subtle">${adapter.attributeCount || 0}</span></div>
                        </div>
                    </div>
                    <div class="mb-3">
                        <div class="spec-label">Base Path</div>
                        <div class="spec-value spec-value-code p-2 bg-body-tertiary border rounded">
                            <i class="bi bi-folder2-open me-2 text-warning"></i>${escapeHtml(adapter.basePath || '(Not Set)')}
                        </div>
                    </div>
                    <div>
                        <div class="spec-label mb-1">Application Scope Attributes</div>
                        <div class="p-2 bg-body-tertiary border rounded">
                            ${attrsHtml}
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function renderSqlSessionFactoryView(items) {
    if (items.length === 0) return renderEmptyCard('No MyBatis SqlSessionFactory configured.');
    const booleanBadge = (val, label) => {
        if (val == null) return '';
        const bg = val ? 'bg-success-subtle text-success-emphasis border-success-subtle' : 'bg-secondary-subtle text-secondary-emphasis border-secondary-subtle';
        return `<span class="badge border ${bg} me-1 mb-1">${escapeHtml(label)}: ${val ? 'ON' : 'OFF'}</span>`;
    };
    return items.map((sf) => `
        <div class="spec-card shadow-sm">
            <div class="spec-card-header">
                <span><i class="bi bi-table me-2"></i>${escapeHtml(sf.beanName || 'SqlSessionFactory')}</span>
                <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(sf.simpleClassName || '')}</span>
            </div>
            <div class="spec-card-body">
                <div class="row g-3 mb-3">
                    <div class="col-md-6">
                        <div class="p-3 bg-body-tertiary rounded border h-100">
                            <div class="spec-label">Environment ID</div>
                            <div class="spec-value fs-4 text-primary">${escapeHtml(sf.environmentId || 'default')}</div>
                            <div class="small text-muted">Transaction: ${escapeHtml(sf.transactionFactorySimpleClassName || 'N/A')}</div>
                        </div>
                    </div>
                    <div class="col-md-6">
                        <div class="p-3 bg-body-tertiary rounded border h-100">
                            <div class="spec-label">Mapped Statements (SQL)</div>
                            <div class="spec-value fs-4 text-success">${Number(sf.mappedStatementsCount || 0).toLocaleString()}</div>
                            <div class="small text-muted">Type Aliases: ${Number(sf.typeAliasesCount || 0).toLocaleString()}</div>
                        </div>
                    </div>
                </div>
                <div class="spec-grid mb-3">
                    <div>
                        <div class="spec-label">Default Executor Type</div>
                        <div class="spec-value spec-value-code small">${escapeHtml(sf.defaultExecutorType || 'SIMPLE')}</div>
                    </div>
                    <div>
                        <div class="spec-label">Default Statement Timeout</div>
                        <div class="spec-value">${sf.defaultStatementTimeout != null ? sf.defaultStatementTimeout + 's' : 'N/A'}</div>
                    </div>
                    <div>
                        <div class="spec-label">Auto Mapping Behavior</div>
                        <div class="spec-value">${escapeHtml(sf.autoMappingBehavior || 'PARTIAL')}</div>
                    </div>
                    <div>
                        <div class="spec-label">DataSource Class</div>
                        <div class="spec-value spec-value-code small">${escapeHtml(sf.dataSourceSimpleClassName || 'N/A')}</div>
                    </div>
                </div>
                <div>
                    <div class="spec-label mb-1">Configuration Flags</div>
                    <div class="p-2 bg-body-tertiary border rounded">
                        ${booleanBadge(sf.cacheEnabled, 'Cache')}
                        ${booleanBadge(sf.lazyLoadingEnabled, 'Lazy Loading')}
                        ${booleanBadge(sf.aggressiveLazyLoading, 'Aggressive Lazy')}
                        ${booleanBadge(sf.multipleResultSetsEnabled, 'Multiple ResultSets')}
                        ${booleanBadge(sf.useColumnLabel, 'Column Label')}
                        ${booleanBadge(sf.useGeneratedKeys, 'Generated Keys')}
                        ${booleanBadge(sf.mapUnderscoreToCamelCase, 'CamelCase Mapping')}
                    </div>
                </div>
            </div>
        </div>
    `).join('');
}

function renderEntityManagerFactoryView(items) {
    if (items.length === 0) return renderEmptyCard('No JPA EntityManagerFactory configured.');
    return items.map((emf) => {
        const entities = emf.entities || [];
        const props = emf.properties || {};
        const queries = emf.entityQueries || [];

        const entityBadges = entities.length > 0
            ? entities.map((e) =>
                `<span class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle me-1 mb-1 font-monospace" title="${escapeHtml(e.className)}">${escapeHtml(e.simpleClassName || e.name)}</span>`
            ).join('')
            : '<span class="text-muted small">No managed entities registered.</span>';

        const queriesHtml = queries.length > 0 ? `
            <div class="mt-3">
                <div class="spec-label mb-1"><i class="bi bi-search me-1"></i>QueryDSL EntityQuery Integration</div>
                <div class="p-3 bg-body-tertiary border rounded">
                    ${queries.map((q) => `
                        <div class="d-flex flex-wrap justify-content-between align-items-center mb-1">
                            <div>
                                <span class="fw-semibold text-primary font-monospace">${escapeHtml(q.beanName)}</span>
                                <span class="text-muted small ms-1">(${escapeHtml(q.simpleClassName)})</span>
                            </div>
                            <div class="small">
                                <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle me-1">Aspect: ${escapeHtml(q.txAspectId || 'N/A')}</span>
                                <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">Templates: ${escapeHtml(q.templates || 'Default')}</span>
                            </div>
                        </div>
                    `).join('')}
                </div>
            </div>
        ` : '';

        return `
            <div class="spec-card shadow-sm">
                <div class="spec-card-header">
                    <span><i class="bi bi-diagram-3 me-2"></i>${escapeHtml(emf.beanName || 'EntityManagerFactory')}</span>
                    <div>
                        <span class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle me-1">${escapeHtml(emf.persistenceUnitName || 'JPA')}</span>
                        <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(emf.simpleClassName || '')}</span>
                    </div>
                </div>
                <div class="spec-card-body">
                    <div class="row g-3 mb-3">
                        <div class="col-md-4">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Persistence Unit</div>
                                <div class="spec-value fs-4 text-primary">${escapeHtml(emf.persistenceUnitName || 'default')}</div>
                                <div class="small text-muted">Status: ${emf.open ? '<span class="text-success fw-semibold">OPEN</span>' : '<span class="text-danger fw-semibold">CLOSED</span>'}</div>
                            </div>
                        </div>
                        <div class="col-md-4">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Managed Entities</div>
                                <div class="spec-value fs-4 text-success">${Number(emf.entityCount || 0).toLocaleString()}</div>
                                <div class="small text-muted">JPA Metamodel Classes</div>
                            </div>
                        </div>
                        <div class="col-md-4">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">DDL Auto / Action</div>
                                <div class="spec-value fs-4 text-info">${escapeHtml(props.hbm2ddlAuto || props.schemaGenAction || 'none')}</div>
                                <div class="small text-muted">Show SQL: ${props.showSql != null ? props.showSql : 'false'}</div>
                            </div>
                        </div>
                    </div>
                    <div class="row g-3 mb-3">
                        <div class="col-md-6">
                            <div class="spec-label">Factory Bean Class</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(emf.factoryBeanClassName || emf.className || 'N/A')}</div>
                        </div>
                        <div class="col-md-6">
                            <div class="spec-label">Provider Implementation</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(emf.className || 'N/A')}</div>
                        </div>
                        <div class="col-md-6">
                            <div class="spec-label">Dialect</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(props.dialect || 'Auto-detected')}</div>
                        </div>
                        <div class="col-md-6">
                            <div class="spec-label">Transaction Coordinator</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(props.transactionCoordinator || 'Standard / Resource-Local')}</div>
                        </div>
                    </div>
                    <div>
                        <div class="spec-label mb-2"><i class="bi bi-boxes me-1"></i>Managed Entity Classes (${emf.entityCount || 0})</div>
                        <div class="p-3 bg-body-tertiary border rounded">
                            ${entityBadges}
                        </div>
                    </div>
                    ${queriesHtml}
                </div>
            </div>
        `;
    }).join('');
}

function renderTemplateRendererView(items) {
    if (items.length === 0) return renderEmptyCard('No TemplateRenderer configured.');
    return items.map((tr) => `
        <div class="spec-card shadow-sm">
            <div class="spec-card-header">
                <span><i class="bi bi-palette me-2"></i>${escapeHtml(tr.engineSimpleClassName || tr.simpleClassName || 'Template Renderer')}</span>
                <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(tr.simpleClassName || '')}</span>
            </div>
            <div class="spec-card-body">
                <div class="row g-3 mb-3">
                    <div class="col-md-6">
                        <div class="p-3 bg-body-tertiary rounded border h-100">
                            <div class="spec-label">Template Engine</div>
                            <div class="spec-value fs-4 text-primary">${escapeHtml(tr.engineSimpleClassName || tr.simpleClassName || 'Default')}</div>
                            <div class="small text-muted text-break">${escapeHtml(tr.engineClassName || tr.className || '')}</div>
                        </div>
                    </div>
                    <div class="col-md-6">
                        <div class="p-3 bg-body-tertiary rounded border h-100">
                            <div class="spec-label">Registered Template Rules</div>
                            <div class="spec-value fs-4 text-info">${Number(tr.templateRulesCount || 0).toLocaleString()}</div>
                            <div class="small text-muted">Configured templates</div>
                        </div>
                    </div>
                </div>
                <div class="spec-grid">
                    <div>
                        <div class="spec-label">Default Encoding</div>
                        <div class="spec-value">${escapeHtml(tr.defaultEncoding || 'UTF-8')}</div>
                    </div>
                    <div>
                        <div class="spec-label">Cache Enabled</div>
                        <div class="spec-value">${tr.cacheEnabled != null ? (tr.cacheEnabled ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">Enabled</span>' : '<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">Disabled</span>') : 'N/A'}</div>
                    </div>
                    <div>
                        <div class="spec-label">Path Prefix</div>
                        <div class="spec-value spec-value-code small">${escapeHtml(tr.prefix || '(None)')}</div>
                    </div>
                    <div>
                        <div class="spec-label">Path Suffix</div>
                        <div class="spec-value spec-value-code small">${escapeHtml(tr.suffix || '(None)')}</div>
                    </div>
                </div>
            </div>
        </div>
    `).join('');
}

function renderViewDispatcherView(items) {
    if (items.length === 0) return renderEmptyCard('No ViewDispatchers configured.');
    return items.map((vd) => {
        const typeBadge = `<span class="badge bg-info-subtle text-info-emphasis border border-info-subtle me-1">${escapeHtml(vd.dispatcherType || 'View Dispatcher')}</span>`;
        const singletonBadge = vd.isSingleton
            ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">Singleton</span>'
            : '<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">Prototype</span>';

        let extraDetail = '';
        if (vd.template || vd.includePageKey) {
            extraDetail = `
                <div class="col-md-6">
                    <div class="p-3 bg-body-tertiary rounded border h-100">
                        <div class="spec-label">Template Layout</div>
                        <div class="spec-value spec-value-code small text-primary mb-1">${escapeHtml(vd.template || '(None)')}</div>
                        <div class="small text-muted">Include Key: <code class="font-monospace">${escapeHtml(vd.includePageKey || 'N/A')}</code></div>
                    </div>
                </div>
            `;
        } else if (vd.templateEngineSimpleClassName || vd.templateEngineClassName) {
            extraDetail = `
                <div class="col-md-6">
                    <div class="p-3 bg-body-tertiary rounded border h-100">
                        <div class="spec-label">Bound Template Engine</div>
                        <div class="spec-value fs-5 text-primary">${escapeHtml(vd.templateEngineSimpleClassName || 'Engine')}</div>
                        <div class="small text-muted font-monospace text-break">${escapeHtml(vd.templateEngineClassName || '')}</div>
                    </div>
                </div>
            `;
        } else {
            extraDetail = `
                <div class="col-md-6">
                    <div class="p-3 bg-body-tertiary rounded border h-100">
                        <div class="spec-label">Scope &amp; Dispatch Mode</div>
                        <div class="spec-value fs-5 text-secondary">${singletonBadge}</div>
                        <div class="small text-muted font-monospace text-break">${escapeHtml(vd.dispatcherType || '')}</div>
                    </div>
                </div>
            `;
        }

        let targetsHtml = '';
        if (vd.targets && vd.targets.length > 0) {
            const blocks = vd.targets.map((t) =>
                `<pre class="bg-body-secondary p-2 rounded border font-monospace small mb-1 text-break" style="white-space: pre-wrap;">${escapeHtml(t)}</pre>`
            ).join('');
            targetsHtml = `
                <div class="mb-3">
                    <div class="spec-label">Target Pointcut</div>
                    ${blocks}
                </div>
            `;
        }

        return `
            <div class="spec-card shadow-sm mb-3">
                <div class="spec-card-header">
                    <span><i class="bi bi-layout-text-window-reverse me-2"></i>${escapeHtml(vd.beanName || 'ViewDispatcher')}</span>
                    <div>
                        ${typeBadge}
                        <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(vd.simpleClassName || '')}</span>
                    </div>
                </div>
                <div class="spec-card-body">
                    <div class="row g-3 mb-3">
                        <div class="col-md-6">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Content Type</div>
                                <div class="spec-value fs-5 text-primary">${escapeHtml(vd.contentType || 'N/A')}</div>
                                <div class="small text-muted font-monospace text-break">${escapeHtml(vd.className || '')}</div>
                            </div>
                        </div>
                        ${extraDetail}
                    </div>
                    ${targetsHtml}
                    <div class="spec-grid">
                        <div>
                            <div class="spec-label">Path Prefix</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(vd.prefix || '(None)')}</div>
                        </div>
                        <div>
                            <div class="spec-label">Path Suffix</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(vd.suffix || '(None)')}</div>
                        </div>
                        <div>
                            <div class="spec-label">Scope</div>
                            <div class="spec-value">${singletonBadge}</div>
                        </div>
                        <div>
                            <div class="spec-label">Technology</div>
                            <div class="spec-value">${escapeHtml(vd.dispatcherType || 'N/A')}</div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function renderSchedulerView(items) {
    if (!items || items.length === 0) return renderEmptyCard('No Schedules configured.');
    return items.map((rule) => {
        const sc = rule.scheduler || {};
        const trigger = rule.trigger || {};
        const triggerBadgeClass = (rule.triggerType === 'CRON')
            ? 'bg-primary-subtle text-primary-emphasis border-primary-subtle'
            : 'bg-info-subtle text-info-emphasis border-info-subtle';

        const jobsRows = (rule.jobs && rule.jobs.length > 0)
            ? rule.jobs.map((j) => `
                <tr>
                    <td class="font-monospace fw-semibold">${escapeHtml(j.translet)}</td>
                    <td>${j.isolated ? '<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">Isolated</span>' : '<span class="text-muted small">Standard</span>'}</td>
                    <td>${j.disabled ? '<span class="badge bg-danger-subtle text-danger-emphasis border border-danger-subtle">Disabled</span>' : '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">Active</span>'}</td>
                </tr>
            `).join('')
            : '<tr><td colspan="3" class="text-muted text-center py-3">No scheduled jobs registered for this rule</td></tr>';

        const startDelayStr = (trigger.startDelaySeconds != null && trigger.startDelaySeconds > 0)
            ? trigger.startDelaySeconds + 's'
            : (sc.startDelaySeconds != null && sc.startDelaySeconds > 0 ? sc.startDelaySeconds + 's (Service)' : 'None');

        return `
            <div class="spec-card shadow-sm mb-3">
                <div class="spec-card-header">
                    <span><i class="bi bi-alarm me-2"></i>${escapeHtml(rule.id || 'Schedule')}</span>
                    <div class="d-flex align-items-center gap-1">
                        <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle font-monospace" title="Scheduler Bean">
                            <i class="bi bi-cpu me-1"></i>${escapeHtml(rule.schedulerBeanId || sc.schedulerName || 'Scheduler')}
                        </span>
                        ${rule.isolated ? '<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">Isolated</span>' : ''}
                        ${rule.disabled ? '<span class="badge bg-danger-subtle text-danger-emphasis border border-danger-subtle">Disabled</span>' : '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">Active</span>'}
                    </div>
                </div>
                <div class="spec-card-body">
                    ${rule.description ? `<div class="text-muted small mb-3"><i class="bi bi-info-circle me-1"></i>${escapeHtml(rule.description)}</div>` : ''}
                    <div class="row g-3 mb-3">
                        <div class="col-lg-6">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="fw-bold small mb-2 text-uppercase text-muted d-flex align-items-center justify-content-between">
                                    <span><i class="bi bi-clock me-1"></i>Trigger Specification</span>
                                    <span class="badge border ${triggerBadgeClass}">${escapeHtml(rule.triggerType || 'N/A')}</span>
                                </div>
                                <div class="mb-2">
                                    <div class="spec-label">Expression / Interval</div>
                                    <div class="spec-value spec-value-code fs-6 text-primary fw-bold">${escapeHtml(rule.expressionSummary || rule.expression || '-')}</div>
                                </div>
                                <div class="row g-2">
                                    <div class="col-6">
                                        <div class="spec-label">Misfire Policy</div>
                                        <div class="spec-value small">${escapeHtml(trigger.misfirePolicy || 'Default')}</div>
                                    </div>
                                    <div class="col-6">
                                        <div class="spec-label">Start Delay</div>
                                        <div class="spec-value small">${escapeHtml(startDelayStr)}</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                        <div class="col-lg-6">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="fw-bold small mb-2 text-uppercase text-muted d-flex align-items-center justify-content-between">
                                    <span><i class="bi bi-gear-wide me-1"></i>Scheduler Engine</span>
                                    <span class="badge ${sc.isClustered ? 'bg-primary-subtle text-primary-emphasis border-primary-subtle' : 'bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle'} border">
                                        ${sc.isClustered ? 'Clustered' : 'Standalone'}
                                    </span>
                                </div>
                                <div class="row g-2">
                                    <div class="col-6">
                                        <div class="spec-label">Quartz Version</div>
                                        <div class="spec-value small">${sc.version ? 'v' + escapeHtml(sc.version) : 'Quartz'} <span class="text-muted font-monospace">(${escapeHtml(sc.schedulerSimpleClassName || 'StdScheduler')})</span></div>
                                    </div>
                                    <div class="col-6">
                                        <div class="spec-label">Thread Pool</div>
                                        <div class="spec-value small">${escapeHtml(sc.threadPoolClass || 'SimpleThreadPool')} <span class="badge bg-body-secondary text-body-secondary border ms-1">Size: ${sc.threadPoolSize != null ? sc.threadPoolSize : 'Default'}</span></div>
                                    </div>
                                    <div class="col-6">
                                        <div class="spec-label">Job Store</div>
                                        <div class="spec-value small">${escapeHtml(sc.jobStoreClass || 'N/A')}${sc.jobStoreSupportsPersistence ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle ms-1">Persistent</span>' : ''}</div>
                                    </div>
                                    <div class="col-6">
                                        <div class="spec-label">Distributed Job Lock</div>
                                        <div class="spec-value spec-value-code small">${escapeHtml(sc.jobLockProviderSimpleClassName || '(None)')}</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                    <div>
                        <div class="fw-bold small mb-2 text-uppercase text-muted d-flex align-items-center justify-content-between">
                            <span><i class="bi bi-list-task me-1"></i>Scheduled Jobs (Translets)</span>
                            <span class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle">${Number(rule.jobCount || 0).toLocaleString()} ${rule.jobCount === 1 ? 'Job' : 'Jobs'}</span>
                        </div>
                        <div class="table-responsive border rounded bg-body-tertiary">
                            <table class="table table-sm table-hover mb-0">
                                <thead>
                                    <tr>
                                        <th>Translet Name</th>
                                        <th>Mode</th>
                                        <th>Status</th>
                                    </tr>
                                </thead>
                                <tbody>${jobsRows}</tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function renderSessionManagerView(items) {
    if (items.length === 0) return renderEmptyCard('No SessionManager configured.');
    return items.map((sm) => {
        const storeLocation = sm.storeDir || sm.redisUri;
        const storeLocIcon = sm.redisUri ? 'bi-hdd-network text-primary' : (sm.storeDir ? 'bi-folder2-open text-warning' : 'bi-cpu text-secondary');
        const storeLocHtml = storeLocation ? `
            <div class="mb-3">
                <div class="spec-label">Store Location / URI</div>
                <div class="spec-value spec-value-code p-2 bg-body-tertiary border rounded">
                    <i class="bi ${storeLocIcon} me-2"></i>${escapeHtml(storeLocation)}
                </div>
            </div>
        ` : '';

        return `
            <div class="spec-card shadow-sm">
                <div class="spec-card-header">
                    <span><i class="bi bi-clock-history me-2"></i>${escapeHtml(sm.beanName || 'SessionManager')}</span>
                    <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(sm.simpleClassName || '')}</span>
                </div>
                <div class="spec-card-body">
                    <div class="row g-3 mb-3">
                        <div class="col-md-4">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Default Max Idle (Timeout)</div>
                                <div class="spec-value fs-4 text-primary">${escapeHtml(sm.defaultMaxIdleSecsFormatted || 'Unlimited')}</div>
                                <div class="small text-muted">${sm.defaultMaxIdleSecs != null ? sm.defaultMaxIdleSecs + ' seconds' : ''}</div>
                            </div>
                        </div>
                        <div class="col-md-4">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Max Active Sessions Limit</div>
                                <div class="spec-value fs-4 text-success">${sm.maxActiveSessions > 0 ? Number(sm.maxActiveSessions).toLocaleString() : 'Unlimited'}</div>
                                <div class="small text-muted">Per-node cache limit</div>
                            </div>
                        </div>
                        <div class="col-md-4">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Session Clustering</div>
                                <div class="spec-value fs-4 text-info">${sm.clusterEnabled ? 'Cluster' : 'Standalone'}</div>
                                <div class="small text-muted">${escapeHtml(sm.sessionStoreSimpleClassName || 'In-Memory')}</div>
                            </div>
                        </div>
                    </div>
                    <div class="spec-grid mb-3">
                        <div>
                            <div class="spec-label">Session Cache</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(sm.cacheSimpleClassName || 'DefaultSessionCache')}</div>
                        </div>
                        <div>
                            <div class="spec-label">Session Store</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(sm.sessionStoreSimpleClassName || 'In-Memory')}</div>
                        </div>
                        <div>
                            <div class="spec-label">Max Idle (New Sessions)</div>
                            <div class="spec-value">${escapeHtml(sm.maxIdleSecsForNewFormatted || 'Default')}</div>
                        </div>
                        <div>
                            <div class="spec-label">Scavenging Interval</div>
                            <div class="spec-value">${escapeHtml(sm.scavengingIntervalFormatted || 'Default')}</div>
                        </div>
                        <div>
                            <div class="spec-label">Cache Eviction Idle Time</div>
                            <div class="spec-value">${escapeHtml(sm.evictionIdleSecsFormatted || 'N/A')}</div>
                        </div>
                        <div>
                            <div class="spec-label">Save On Create</div>
                            <div class="spec-value">${sm.saveOnCreate ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">true</span>' : 'false'}</div>
                        </div>
                        <div>
                            <div class="spec-label">Remove Unloadable Sessions</div>
                            <div class="spec-value">${sm.removeUnloadableSessions ? '<span class="badge bg-danger-subtle text-danger-emphasis border border-danger-subtle">true</span>' : 'false'}</div>
                        </div>
                    </div>
                    ${storeLocHtml}
                </div>
            </div>
        `;
    }).join('');
}

function renderLocaleResolverView(items) {
    if (items.length === 0) return renderEmptyCard('No LocaleResolver configured.');
    return items.map((lr) => {
        const supportedBadges = (lr.supportedLocales && lr.supportedLocales.length > 0)
            ? lr.supportedLocales.map((l) => `<span class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle me-1 mb-1">${escapeHtml(l)}</span>`).join('')
            : '<span class="text-muted small">All supported</span>';

        return `
            <div class="spec-card shadow-sm">
                <div class="spec-card-header">
                    <span><i class="bi bi-globe2 me-2"></i>${escapeHtml(lr.beanName || 'LocaleResolver')}</span>
                    <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(lr.simpleClassName || '')}</span>
                </div>
                <div class="spec-card-body">
                    <div class="row g-3 mb-3">
                        <div class="col-md-6">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Default Locale</div>
                                <div class="spec-value fs-4 text-primary">${escapeHtml(lr.defaultLocale || 'System Default')}</div>
                                <div class="small text-muted">Timezone: ${escapeHtml(lr.defaultTimeZone || 'System Default')}</div>
                            </div>
                        </div>
                        <div class="col-md-6">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Supported Locales</div>
                                <div class="mt-2">${supportedBadges}</div>
                            </div>
                        </div>
                    </div>
                    ${lr.cookieName ? `
                        <div class="spec-label mb-1">Cookie Settings</div>
                        <div class="spec-grid p-3 bg-body-tertiary border rounded mb-3">
                            <div>
                                <div class="spec-label">Cookie Name</div>
                                <div class="spec-value spec-value-code small">${escapeHtml(lr.cookieName)}</div>
                            </div>
                            <div>
                                <div class="spec-label">Max Age</div>
                                <div class="spec-value">${lr.cookieMaxAge != null ? lr.cookieMaxAge + 's' : 'Session'}</div>
                            </div>
                            <div>
                                <div class="spec-label">Path</div>
                                <div class="spec-value spec-value-code small">${escapeHtml(lr.cookiePath || '/')}</div>
                            </div>
                            <div>
                                <div class="spec-label">Domain</div>
                                <div class="spec-value">${escapeHtml(lr.cookieDomain || '(Current Domain)')}</div>
                            </div>
                        </div>
                    ` : ''}
                </div>
            </div>
        `;
    }).join('');
}

function renderCorsProcessorView(items) {
    if (items.length === 0) return renderEmptyCard('No CORS Processor configured.');
    return items.map((cors) => `
        <div class="spec-card shadow-sm">
            <div class="spec-card-header">
                <span><i class="bi bi-shield-check me-2"></i>${escapeHtml(cors.beanName || 'CorsProcessor')}</span>
                <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(cors.simpleClassName || '')}</span>
            </div>
            <div class="spec-card-body">
                <div class="row g-3 mb-3">
                    <div class="col-md-6">
                        <div class="p-3 bg-body-tertiary rounded border h-100">
                            <div class="spec-label">Allowed Origins</div>
                            <div class="mt-2">${renderBadges(cors.allowedOrigins, 'bg-primary-subtle text-primary-emphasis border-primary-subtle')}</div>
                        </div>
                    </div>
                    <div class="col-md-6">
                        <div class="p-3 bg-body-tertiary rounded border h-100">
                            <div class="spec-label">Allowed Methods</div>
                            <div class="mt-2">${renderBadges(cors.allowedMethods, 'bg-info-subtle text-info-emphasis border-info-subtle')}</div>
                        </div>
                    </div>
                </div>
                <div class="spec-grid mb-3">
                    <div>
                        <div class="spec-label">Allow Credentials</div>
                        <div class="spec-value">${cors.allowCredentials ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">true</span>' : 'false'}</div>
                    </div>
                    <div>
                        <div class="spec-label">Preflight Max Age</div>
                        <div class="spec-value">${cors.maxAgeSeconds != null ? cors.maxAgeSeconds + 's' : 'Default'}</div>
                    </div>
                </div>
                <div class="mb-3">
                    <div class="spec-label mb-1">Allowed Headers</div>
                    <div class="p-2 bg-body-tertiary border rounded">
                        ${renderBadges(cors.allowedHeaders, 'bg-secondary-subtle text-secondary-emphasis border-secondary-subtle')}
                    </div>
                </div>
                <div>
                    <div class="spec-label mb-1">Exposed Headers</div>
                    <div class="p-2 bg-body-tertiary border rounded">
                        ${renderBadges(cors.exposedHeaders, 'bg-secondary-subtle text-secondary-emphasis border-secondary-subtle')}
                    </div>
                </div>
            </div>
        </div>
    `).join('');
}

function renderSseEmitterRegistryView(items) {
    if (!items || items.length === 0) return renderEmptyCard('No SSE Emitter Registry configured.');
    return items.map((sse) => {
        const capacityText = sse.maxEmitters > 0 ? Number(sse.maxEmitters).toLocaleString() : 'Unlimited';
        const overflowPolicy = sse.overflowPolicy || 'REJECT';
        const policyBadgeClass = (overflowPolicy === 'CLOSE_OLDEST')
            ? 'bg-warning-subtle text-warning-emphasis border-warning-subtle'
            : 'bg-info-subtle text-info-emphasis border-info-subtle';
        const policyHint = (overflowPolicy === 'CLOSE_OLDEST')
            ? 'Close oldest emitter when full'
            : 'Reject new emitters when full';
        const heartbeatCommentDisplay = (sse.heartbeatComment && sse.heartbeatComment.length > 0)
            ? `:${sse.heartbeatComment}`
            : 'Default (:)';
        const heartbeatIntervalDetail = (sse.heartbeatIntervalMillis != null && sse.heartbeatIntervalMillis > 0)
            ? `${Number(sse.heartbeatIntervalMillis).toLocaleString()} ms · ${sse.asyncHeartbeat ? 'Async' : 'Sync'} dispatch`
            : 'Heartbeat disabled';
        const defaultTimeoutDetail = (sse.defaultTimeoutMillis != null && sse.defaultTimeoutMillis > 0)
            ? `${Number(sse.defaultTimeoutMillis).toLocaleString()} ms`
            : (sse.defaultTimeoutMillis != null && sse.defaultTimeoutMillis <= 0 ? 'No automatic timeout' : 'Uses server connector default');

        return `
            <div class="spec-card shadow-sm mb-3">
                <div class="spec-card-header">
                    <span><i class="bi bi-broadcast-pin me-2"></i>${escapeHtml(sse.beanName || 'SseEmitterRegistry')}</span>
                    <div class="d-flex align-items-center gap-1">
                        ${sse.enabled ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">Enabled</span>' : '<span class="badge bg-danger-subtle text-danger-emphasis border border-danger-subtle">Disabled</span>'}
                        <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(sse.simpleClassName || '')}</span>
                    </div>
                </div>
                <div class="spec-card-body">
                    <div class="row g-3 mb-3">
                        <div class="col-md-4">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Max Capacity</div>
                                <div class="spec-value fs-4 text-primary">${escapeHtml(capacityText)}</div>
                                <div class="small text-muted">${sse.maxEmitters > 0 ? escapeHtml(policyHint) : 'No emitter limit'}</div>
                            </div>
                        </div>
                        <div class="col-md-4">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Heartbeat Interval</div>
                                <div class="spec-value fs-4 text-success">${escapeHtml(sse.heartbeatIntervalFormatted || 'Disabled')}</div>
                                <div class="small text-muted">${escapeHtml(heartbeatIntervalDetail)}</div>
                            </div>
                        </div>
                        <div class="col-md-4">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label">Default Timeout</div>
                                <div class="spec-value fs-4 text-info">${escapeHtml(sse.defaultTimeoutFormatted || 'Server Default')}</div>
                                <div class="small text-muted">${escapeHtml(defaultTimeoutDetail)}</div>
                            </div>
                        </div>
                    </div>
                    <div class="spec-grid">
                        <div>
                            <div class="spec-label">Registry Class</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(sse.className || '')}</div>
                        </div>
                        <div>
                            <div class="spec-label">Web Service / Context</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(sse.serviceName || sse.contextName || '(Default)')}${sse.serviceName && sse.contextName ? ` <span class="text-muted">(${escapeHtml(sse.contextName)})</span>` : ''}</div>
                        </div>
                        <div>
                            <div class="spec-label">Overflow Policy</div>
                            <div class="spec-value"><span class="badge border ${policyBadgeClass}">${escapeHtml(overflowPolicy)}</span></div>
                        </div>
                        <div>
                            <div class="spec-label">Heartbeat Frame Comment</div>
                            <div class="spec-value spec-value-code small">${escapeHtml(heartbeatCommentDisplay)}</div>
                        </div>
                        <div>
                            <div class="spec-label">Async Heartbeat</div>
                            <div class="spec-value">${sse.asyncHeartbeat ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">true</span>' : '<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">false</span>'}</div>
                        </div>
                    </div>
                </div>
            </div>
        `;
    }).join('');
}

function renderRedisClientView(items) {
    if (items.length === 0) return renderEmptyCard('No Redis Client or Pool configured.');
    return items.map((rc) => `
        <div class="spec-card shadow-sm">
            <div class="spec-card-header">
                <span><i class="bi bi-layers-half me-2"></i>${escapeHtml(rc.beanName || 'RedisClient')}</span>
                <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">${escapeHtml(rc.simpleClassName || '')}</span>
            </div>
            <div class="spec-card-body">
                <div class="mb-3">
                    <div class="spec-label">Redis URI / Endpoint</div>
                    <div class="spec-value spec-value-code text-primary">${escapeHtml(rc.redisUri || (rc.host ? rc.host + ':' + rc.port : 'N/A'))}</div>
                </div>
                <div class="spec-grid">
                    <div>
                        <div class="spec-label">Database Index</div>
                        <div class="spec-value">${rc.database != null ? rc.database : 0}</div>
                    </div>
                    <div>
                        <div class="spec-label">Pool Size</div>
                        <div class="spec-value"><span class="badge bg-info-subtle text-info-emphasis border border-info-subtle">${rc.poolSize || 'Default'}</span></div>
                    </div>
                    <div>
                        <div class="spec-label">SSL / TLS</div>
                        <div class="spec-value">${rc.ssl ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">Enabled</span>' : 'Disabled'}</div>
                    </div>
                    <div>
                        <div class="spec-label">Command Timeout</div>
                        <div class="spec-value">${escapeHtml(formatDuration(rc.timeout))}</div>
                    </div>
                </div>
            </div>
        </div>
    `).join('');
}

function renderServerView(items) {
    if (items.length === 0) return renderEmptyCard('No Server components configured.');
    return items.map((srv) => {
        const srvType = srv.serverType || 'Server';
        let typeBadgeClass = 'bg-secondary-subtle text-secondary-emphasis border-secondary-subtle';
        if (srvType === 'Netty') {
            typeBadgeClass = 'bg-success-subtle text-success-emphasis border-success-subtle';
        } else if (srvType === 'Undertow') {
            typeBadgeClass = 'bg-primary-subtle text-primary-emphasis border-primary-subtle';
        } else if (srvType === 'Jetty') {
            typeBadgeClass = 'bg-info-subtle text-info-emphasis border-info-subtle';
        }

        const listenersHtml = (srv.listeners && srv.listeners.length > 0) ? `
            <div class="table-responsive border rounded bg-body-tertiary">
                <table class="table table-sm table-hover mb-0">
                    <thead>
                        <tr>
                            <th>Host / Address</th>
                            <th>Port</th>
                            <th>Protocol</th>
                            <th>SSL/TLS</th>
                            <th>Options</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${srv.listeners.map((l) => `
                            <tr>
                                <td>${escapeHtml(l.host || '0.0.0.0')}</td>
                                <td>${l.port != null ? l.port : 'Auto'}</td>
                                <td>${escapeHtml(l.protocol || (l.http2 ? 'HTTP/2' : 'HTTP/1.1'))}</td>
                                <td>${l.ssl ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">SSL</span>' : '<span class="text-muted small">No</span>'}</td>
                                <td class="small text-muted">
                                    ${l.backlog ? 'Backlog: ' + l.backlog : ''}
                                    ${l.tcpNoDelay != null ? (l.tcpNoDelay ? ' • tcpNoDelay' : '') : ''}
                                    ${l.keepAlive != null ? (l.keepAlive ? ' • keepAlive' : '') : ''}
                                </td>
                            </tr>
                        `).join('')}
                    </tbody>
                </table>
            </div>
        ` : '<div class="text-muted small">No listeners configured</div>';

        const contextsHtml = (srv.contexts && srv.contexts.length > 0) ? `
            <div class="mb-3">
                <div class="spec-label mb-2">Deployed Web Contexts</div>
                <div class="d-flex flex-wrap gap-2">
                    ${srv.contexts.map((c) => `
                        <span class="badge bg-body-tertiary text-body-emphasis border px-2 py-1 font-monospace">
                            <i class="bi bi-folder2-open me-1 text-primary"></i>${escapeHtml(c.contextPath || c.name || '/')}
                            ${c.name && c.contextPath && c.name !== c.contextPath ? `<span class="text-muted ms-1">(${escapeHtml(c.name)})</span>` : ''}
                        </span>
                    `).join('')}
                </div>
            </div>
        ` : '';

        let handlersHtml = '';
        const hasEncoding = srv.encoding || srv.encodingWrapper || srv.gzipHandler;
        const hasAccessLog = srv.accessLog || srv.accessLogWrapper;
        if (hasEncoding || hasAccessLog) {
            let encDetails = '';
            if (srv.encoding) {
                const provs = srv.encoding.providers ? srv.encoding.providers.join(', ') : 'gzip';
                encDetails = `<div>Providers: <span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">${escapeHtml(provs)}</span></div>`;
                if (srv.encoding.predicates && srv.encoding.predicates.length > 0) {
                    encDetails += srv.encoding.predicates.map((p) => `
                        <div class="mt-2 small text-muted">
                            ${p.contentSizeLargerThanFormatted ? `<span class="fw-semibold">Size > ${escapeHtml(p.contentSizeLargerThanFormatted)}</span>: ` : ''}
                            ${p.mediaTypes ? p.mediaTypes.map((m) => `<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle me-1">${escapeHtml(m)}</span>`).join('') : ''}
                        </div>
                    `).join('');
                }
            } else if (srv.gzipHandler) {
                encDetails = `
                    <div>Min Gzip Size: <span class="fw-semibold">${escapeHtml(srv.gzipHandler.minGzipSizeFormatted || (srv.gzipHandler.minGzipSize + ' B'))}</span></div>
                    ${srv.gzipHandler.includedMimeTypes ? `<div class="mt-1">${renderBadges(srv.gzipHandler.includedMimeTypes, 'bg-secondary-subtle text-secondary-emphasis border-secondary-subtle')}</div>` : ''}
                `;
            } else if (srv.encodingWrapper) {
                const provs = srv.encodingWrapper.providers ? srv.encodingWrapper.providers.join(', ') : 'gzip';
                encDetails = `<div>Providers: <span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">${escapeHtml(provs)}</span></div>`;
            }

            let logDetails = '';
            const accessLog = srv.accessLog || srv.accessLogWrapper;
            if (accessLog) {
                logDetails = `
                    <div class="small font-monospace p-2 bg-body-tertiary border rounded text-break mb-1">${escapeHtml(accessLog.formatString || 'N/A')}</div>
                    ${accessLog.category ? `<div class="small text-muted">Category: <span class="font-monospace">${escapeHtml(accessLog.category)}</span></div>` : ''}
                `;
            }

            handlersHtml = `
                <div class="row g-3 mb-3">
                    ${hasEncoding ? `
                        <div class="${hasAccessLog ? 'col-md-6' : 'col-12'}">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label mb-2"><i class="bi bi-file-zip me-1"></i>Content Compression (Gzip / Encoding)</div>
                                ${encDetails}
                            </div>
                        </div>
                    ` : ''}
                    ${hasAccessLog ? `
                        <div class="${hasEncoding ? 'col-md-6' : 'col-12'}">
                            <div class="p-3 bg-body-tertiary rounded border h-100">
                                <div class="spec-label mb-2"><i class="bi bi-journal-text me-1"></i>Access / Request Log</div>
                                ${logDetails}
                            </div>
                        </div>
                    ` : ''}
                </div>
            `;
        }

        return `
            <div class="spec-card shadow-sm">
                <div class="spec-card-header">
                    <div class="d-flex align-items-center gap-2">
                        <span><i class="bi bi-hdd-network me-2"></i>${escapeHtml(srv.beanName || 'Server')}</span>
                        <span class="badge ${typeBadgeClass} border">${escapeHtml(srvType)}</span>
                        ${srv.version ? `<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">v${escapeHtml(srv.version)}</span>` : ''}
                    </div>
                    <span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle small">${escapeHtml(srv.simpleClassName || '')}</span>
                </div>
                <div class="spec-card-body">
                    <div class="spec-grid mb-3">
                        <div>
                            <div class="spec-label">Proxy Address Forwarding</div>
                            <div class="spec-value">
                                ${srv.proxyAddressForwarding ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">Enabled (X-Forwarded-*)</span>' : '<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">Disabled</span>'}
                            </div>
                        </div>
                        <div>
                            <div class="spec-label">Virtual Threads (Java 21+)</div>
                            <div class="spec-value">
                                ${srv.virtualThreads ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">Enabled</span>' : (srv.virtualThreads === false ? '<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">Disabled</span>' : '<span class="text-muted small">N/A</span>')}
                            </div>
                        </div>
                        <div>
                            <div class="spec-label">Graceful Shutdown</div>
                            <div class="spec-value">
                                ${srv.shutdownGracefully ? `<span class="badge bg-primary-subtle text-primary-emphasis border border-primary-subtle">Enabled (${srv.shutdownTimeoutSecs ? srv.shutdownTimeoutSecs + 's' : 'Drain'})</span>` : '<span class="text-muted">Forceful</span>'}
                            </div>
                        </div>
                        <div>
                            <div class="spec-label">Auto Start</div>
                            <div class="spec-value">
                                ${srv.autoStart !== false ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">true</span>' : 'false'}
                            </div>
                        </div>
                    </div>
                    ${srvType === 'Netty' ? `
                        <div class="p-3 bg-body-tertiary rounded border mb-3">
                            <div class="spec-label mb-2"><i class="bi bi-cpu me-1"></i>Netty Transport &amp; Threading Specifications</div>
                            <div class="spec-grid">
                                <div>
                                    <div class="spec-label">Native Transport</div>
                                    <div class="spec-value">${srv.nativeTransport ? '<span class="badge bg-success-subtle text-success-emphasis border border-success-subtle">Epoll / KQueue</span>' : '<span class="badge bg-secondary-subtle text-secondary-emphasis border border-secondary-subtle">NIO</span>'}</div>
                                </div>
                                <div>
                                    <div class="spec-label">Boss / Worker Threads</div>
                                    <div class="spec-value">${srv.bossThreads != null ? srv.bossThreads : 1} Boss / ${srv.workerThreads != null && srv.workerThreads > 0 ? srv.workerThreads : 'Auto'} Worker</div>
                                </div>
                                <div>
                                    <div class="spec-label">Max Content Length</div>
                                    <div class="spec-value">${escapeHtml(srv.maxContentLengthFormatted || (srv.maxContentLength ? srv.maxContentLength + ' B' : '10 MB'))}</div>
                                </div>
                                <div>
                                    <div class="spec-label">Thread Prefix</div>
                                    <div class="spec-value font-monospace small">${escapeHtml(srv.threadNamePrefix || 'netty-task-')}</div>
                                </div>
                            </div>
                        </div>
                    ` : ''}
                    ${srvType === 'Undertow' ? `
                        <div class="p-3 bg-body-tertiary rounded border mb-3">
                            <div class="spec-label mb-2"><i class="bi bi-cpu me-1"></i>Undertow XNIO Worker &amp; Option Specifications</div>
                            <div class="spec-grid">
                                <div>
                                    <div class="spec-label">Worker Name</div>
                                    <div class="spec-value font-monospace">${escapeHtml(srv.workerName || 'TOW')}</div>
                                </div>
                                <div>
                                    <div class="spec-label">Worker IO Threads</div>
                                    <div class="spec-value">${srv.workerIoThreads != null ? srv.workerIoThreads : 'Default'}</div>
                                </div>
                                <div>
                                    <div class="spec-label">Worker Task Max Threads</div>
                                    <div class="spec-value">${srv.workerTaskMaxThreads != null ? srv.workerTaskMaxThreads : 'Default'}</div>
                                </div>
                                <div>
                                    <div class="spec-label">URL Decode &amp; Charset</div>
                                    <div class="spec-value">${srv.decodeUrl !== false ? 'true' : 'false'} (${escapeHtml(srv.urlCharset || 'UTF-8')})</div>
                                </div>
                            </div>
                        </div>
                    ` : ''}
                    ${srvType === 'Jetty' ? `
                        <div class="p-3 bg-body-tertiary rounded border mb-3">
                            <div class="spec-label mb-2"><i class="bi bi-cpu me-1"></i>Jetty Thread Pool &amp; Connection Specifications</div>
                            <div class="spec-grid">
                                <div>
                                    <div class="spec-label">Thread Pool Implementation</div>
                                    <div class="spec-value font-monospace small">${escapeHtml((srv.threadPool && srv.threadPool.simpleClassName) || 'QueuedThreadPool')}</div>
                                </div>
                                <div>
                                    <div class="spec-label">Min / Max Threads</div>
                                    <div class="spec-value">${(srv.threadPool && srv.threadPool.minThreads) || 'N/A'} ~ ${(srv.threadPool && srv.threadPool.maxThreads) || 'N/A'}</div>
                                </div>
                                <div>
                                    <div class="spec-label">Max Connections</div>
                                    <div class="spec-value">${srv.maxConnections != null ? srv.maxConnections : 'Unlimited'}</div>
                                </div>
                            </div>
                        </div>
                    ` : ''}
                    <div class="mb-3">
                        <div class="spec-label mb-2">Network Listeners &amp; Connectors</div>
                        ${listenersHtml}
                    </div>
                    ${handlersHtml}
                    ${contextsHtml}
                </div>
            </div>
        `;
    }).join('');
}

function renderGenericView(items, props, formatApon) {
    const rawData = (items && items.length > 0) ? items : props;
    const aponText = stringifyApon(rawData);
    const highlighted = formatApon(aponText);
    return `
        <div class="spec-card shadow-sm">
            <div class="spec-card-header">
                <span><i class="bi bi-layers me-2"></i>Specifications</span>
            </div>
            <div class="spec-card-body">
                <pre class="m-0" style="white-space: pre; overflow-x: auto; font-size: 0.875rem;">${highlighted}</pre>
            </div>
        </div>
    `;
}

const RENDERERS = {
    dataSource: (items) => renderDataSourceView(items),
    asyncTaskExecutor: (items) => renderExecutorView(items),
    multipartFormDataParser: (items) => renderMultipartView(items),
    eventPublisher: (items, props) => renderEventPublisherView(items, props),
    messageSource: (items) => renderMessageSourceView(items),
    applicationAdapter: (items) => renderApplicationAdapterView(items),
    sqlSessionFactory: (items) => renderSqlSessionFactoryView(items),
    entityManagerFactory: (items) => renderEntityManagerFactoryView(items),
    templateRenderer: (items) => renderTemplateRendererView(items),
    viewDispatcher: (items) => renderViewDispatcherView(items),
    scheduler: (items) => renderSchedulerView(items),
    sessionManager: (items) => renderSessionManagerView(items),
    localeResolver: (items) => renderLocaleResolverView(items),
    corsProcessor: (items) => renderCorsProcessorView(items),
    sseEmitterRegistry: (items) => renderSseEmitterRegistryView(items),
    redisClient: (items) => renderRedisClientView(items),
    server: (items) => renderServerView(items)
};

/**
 * Renders HTML specification cards for non-environment component types.
 */
export function renderComponentSpecHtml(id, comp, formatApon) {
    const items = comp?.items || [];
    const props = comp?.properties || {};
    const renderer = RENDERERS[id];
    if (renderer) {
        return renderer(items, props);
    }
    return renderGenericView(items, props, formatApon);
}
