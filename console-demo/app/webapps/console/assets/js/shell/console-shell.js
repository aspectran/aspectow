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

/**
 * Hybrid App Shell router and lifecycle manager for Aspectow Console.
 * Intercepts links marked with [data-spa-route] and mounts Vue unit apps
 * inside #content-area while leaving legacy Thymeleaf links as full navigations.
 */

const ROUTES = [
    {
        id: 'home',
        pattern: /^\/$/,
        paramNames: [],
        module: '@console/apps/home-app.js',
        loadingMessage: 'Loading Console...'
    },
    {
        id: 'cluster-nodes',
        pattern: /^\/cluster\/nodes(?:\/popup)?\/?$/,
        paramNames: [],
        module: '@console/apps/cluster-nodes-app.js',
        loadingMessage: 'Loading Cluster Nodes...'
    },
    {
        id: 'cluster-build',
        pattern: /^\/cluster\/build\/?$/,
        paramNames: [],
        module: '@console/apps/cluster-build-app.js',
        loadingMessage: 'Loading Build & Deployment...'
    },
    {
        id: 'cluster-audit',
        pattern: /^\/cluster\/build\/audit\/?$/,
        paramNames: [],
        module: '@console/apps/cluster-audit-app.js',
        loadingMessage: 'Loading Audit Trail...'
    },
    {
        id: 'cluster-commands',
        pattern: /^\/cluster\/commands(?:\/popup)?\/?$/,
        paramNames: [],
        module: '@console/apps/cluster-commands-app.js',
        loadingMessage: 'Loading Remote Commands...'
    },
    {
        id: 'cluster-scheduler',
        pattern: /^\/cluster\/scheduler\/?$/,
        paramNames: [],
        module: '@console/apps/cluster-scheduler-app.js',
        loadingMessage: 'Loading Scheduler Manager...'
    },
    {
        id: 'appmon-dashboard',
        pattern: /^\/appmon\/dashboard(?:\/popup)?(?:\/([^/]*))?\/?$/,
        paramNames: ['appsToSubscribe'],
        module: '@console/apps/appmon-dashboard-app.js',
        loadingMessage: 'Loading Dashboard...'
    },
    {
        id: 'vault-list',
        pattern: /^\/vault\/?$/,
        paramNames: [],
        module: '@console/apps/vault-list-app.js',
        loadingMessage: 'Loading Vault...'
    },
    {
        id: 'vault-tool',
        pattern: /^\/vault\/tool\/?$/,
        paramNames: [],
        module: '@console/apps/vault-tool-app.js',
        loadingMessage: 'Loading Vault Tool...'
    },
    {
        id: 'user-list',
        pattern: /^\/user\/?$/,
        paramNames: [],
        module: '@console/apps/user-list-app.js',
        loadingMessage: 'Loading Users...'
    },
    {
        id: 'user-login-history',
        pattern: /^\/user\/login-history\/?$/,
        paramNames: [],
        module: '@console/apps/user-login-history-app.js',
        loadingMessage: 'Loading Login History...'
    },
    {
        id: 'user-audit-log',
        pattern: /^\/user\/audit-log\/?$/,
        paramNames: [],
        module: '@console/apps/user-audit-log-app.js',
        loadingMessage: 'Loading Audit Log...'
    },
    {
        id: 'admin-notification',
        pattern: /^\/admin\/notification\/?$/,
        paramNames: [],
        module: '@console/apps/admin-notification-app.js',
        loadingMessage: 'Loading Push & Notifications...'
    },
    {
        id: 'framework-anatomy',
        pattern: /^\/framework\/anatomy(?:\/([^/]*))?$/,
        paramNames: ['contextName'],
        module: '@console/apps/framework-anatomy-app.js',
        loadingMessage: 'Loading Framework Anatomy...'
    },
    {
        id: 'framework-components',
        pattern: /^\/framework\/components(?:\/([^/]*))?$/,
        paramNames: ['contextName'],
        module: '@console/apps/framework-components-app.js',
        loadingMessage: 'Loading Framework Components...'
    },
    {
        id: 'framework-logging',
        pattern: /^\/framework\/logging\/?$/,
        paramNames: [],
        module: '@console/apps/framework-logging-app.js',
        loadingMessage: 'Loading Framework Logging...'
    },
    {
        id: 'framework-wildcard',
        pattern: /^\/framework\/wildcard\/?$/,
        paramNames: [],
        module: '@console/apps/framework-wildcard-app.js',
        loadingMessage: 'Loading Wildcard Tester...'
    },
    {
        id: 'framework-asel',
        pattern: /^\/framework\/asel\/?$/,
        paramNames: [],
        module: '@console/apps/framework-asel-app.js',
        loadingMessage: 'Loading AsEL Tester...'
    },
    {
        id: 'framework-apon',
        pattern: /^\/framework\/apon\/?$/,
        paramNames: [],
        module: '@console/apps/framework-apon-app.js',
        loadingMessage: 'Loading APON Converter...'
    }
];

let activeCleanup = null;
let activeScrollRestoreCleanup = null;
let activeLoadingObserver = null;
let navigationToken = 0;
let isRedirectingToLogin = false;

function getBasePath() {
    return typeof CONTEXT_PATH !== 'undefined' ? CONTEXT_PATH : '';
}

function redirectToLogin() {
    if (isRedirectingToLogin) {
        return;
    }
    isRedirectingToLogin = true;
    const basePath = getBasePath();
    const referrer = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.href = `${basePath}/auth/login?referrer=${referrer}`;
}

function isConsoleApiRequest(input) {
    try {
        const rawUrl = (typeof input === 'string') ? input : (input && input.url);
        if (!rawUrl) return false;
        const targetUrl = new URL(rawUrl, window.location.href);
        if (targetUrl.origin !== window.location.origin) {
            return false;
        }
        const basePath = getBasePath();
        if (basePath && !targetUrl.pathname.startsWith(basePath)) {
            return false;
        }
        const relativePath = stripBasePath(targetUrl.pathname);
        if (relativePath.startsWith('/auth/') || /^\/nodes\/(?:.+\/)?(?:ping|polling(?:\/.*)?)$/.test(relativePath)) {
            return false;
        }
        return true;
    } catch {
        return false;
    }
}

function installAuthFetchInterceptor() {
    if (window.__consoleAuthFetchInstalled || typeof window.fetch !== 'function') {
        return;
    }
    window.__consoleAuthFetchInstalled = true;
    const originalFetch = window.fetch.bind(window);

    window.fetch = async function(input, init) {
        const response = await originalFetch(input, init);
        if (response.status === 401 && isConsoleApiRequest(input)) {
            redirectToLogin();
            return new Promise(() => {});
        }
        return response;
    };
}

function stripBasePath(pathname) {
    const basePath = getBasePath();
    if (basePath && pathname.startsWith(basePath)) {
        const stripped = pathname.slice(basePath.length);
        return stripped.startsWith('/') ? stripped : '/' + stripped;
    }
    return pathname;
}

function matchRoute(pathname) {
    const relativePath = stripBasePath(pathname);
    for (const route of ROUTES) {
        const match = relativePath.match(route.pattern);
        if (match) {
            const params = {};
            if (route.paramNames) {
                route.paramNames.forEach((name, idx) => {
                    const raw = match[idx + 1];
                    params[name] = raw ? decodeURIComponent(raw) : '';
                });
            }
            return { route, params };
        }
    }
    return null;
}

function cleanupBootstrapArtifacts() {
    if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
        document.querySelectorAll('.modal.show').forEach((modalEl) => {
            const instance = bootstrap.Modal.getInstance(modalEl);
            if (instance) {
                instance.hide();
            }
        });
    }
    document.querySelectorAll('.modal-backdrop, .tooltip.show, .popover.show').forEach((el) => {
        el.remove();
    });
    document.body.classList.remove('modal-open');
    document.body.style.removeProperty('overflow');
    document.body.style.removeProperty('padding-right');
}

function cleanupActiveApp() {
    if (activeLoadingObserver) {
        activeLoadingObserver.disconnect();
        activeLoadingObserver = null;
    }
    if (typeof activeScrollRestoreCleanup === 'function') {
        activeScrollRestoreCleanup();
        activeScrollRestoreCleanup = null;
    }
    if (typeof activeCleanup === 'function') {
        try {
            activeCleanup();
        } catch (err) {
            console.error('Error during Vue app cleanup:', err);
        }
        activeCleanup = null;
    }
    cleanupBootstrapArtifacts();
}

function getContentContainer() {
    return document.querySelector('#content-area > .container-fluid');
}

function removeLoadingIndicators(container) {
    if (!container) return;
    container.querySelectorAll('.console-loading-indicator').forEach((el) => el.remove());
}

function prepareMountContainer(preserveInitialState = false) {
    const container = getContentContainer();
    if (!container) return null;

    let initialStateScript = null;
    if (preserveInitialState) {
        initialStateScript = container.querySelector('#initial-state');
        if (initialStateScript) {
            initialStateScript = initialStateScript.cloneNode(true);
        }
    }

    const existingIndicator = container.querySelector('.console-loading-indicator');
    container.innerHTML = '';
    if (initialStateScript) {
        container.appendChild(initialStateScript);
    }
    if (existingIndicator) {
        container.appendChild(existingIndicator);
    }

    const mountTarget = document.createElement('div');
    mountTarget.id = 'vue-app-mount';
    container.appendChild(mountTarget);
    return mountTarget;
}

function observeMountReady(mountEl, token) {
    const container = getContentContainer();
    if (!mountEl || !container) return;

    if (mountEl.firstElementChild) {
        removeLoadingIndicators(container);
        return;
    }

    if (typeof MutationObserver === 'undefined') {
        removeLoadingIndicators(container);
        return;
    }

    const observer = new MutationObserver(() => {
        if (token !== navigationToken) {
            observer.disconnect();
            if (activeLoadingObserver === observer) {
                activeLoadingObserver = null;
            }
            return;
        }
        if (mountEl.firstElementChild) {
            removeLoadingIndicators(container);
            observer.disconnect();
            if (activeLoadingObserver === observer) {
                activeLoadingObserver = null;
            }
        }
    });
    activeLoadingObserver = observer;
    observer.observe(mountEl, { childList: true });
}

function isAppLoadingPlaceholder(mountEl) {
    if (!mountEl || !mountEl.firstElementChild) return true;
    const first = mountEl.firstElementChild;
    return first.children.length === 1 && first.firstElementChild?.classList.contains('spinner-border');
}

function scheduleScrollRestore(mountEl, targetY, token) {
    if (typeof targetY !== 'number' || targetY <= 0) {
        window.scrollTo({ top: 0, behavior: 'instant' });
        window.dispatchEvent(new CustomEvent('console:navigate'));
        return;
    }

    let resizeObserver = null;
    let mutationObserver = null;
    let timerId = null;
    let done = false;

    const finish = () => {
        if (done) return;
        done = true;
        if (mountEl) {
            mountEl.style.visibility = '';
        }
        if (resizeObserver) {
            resizeObserver.disconnect();
            resizeObserver = null;
        }
        if (mutationObserver) {
            mutationObserver.disconnect();
            mutationObserver = null;
        }
        if (timerId) {
            clearTimeout(timerId);
            timerId = null;
        }
        window.removeEventListener('wheel', finish);
        window.removeEventListener('touchstart', finish);
        if (activeScrollRestoreCleanup === finish) {
            activeScrollRestoreCleanup = null;
        }
    };

    const tryRestore = () => {
        if (done || token !== navigationToken) {
            finish();
            return;
        }
        const maxScrollY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        if (maxScrollY >= targetY - 2 || !isAppLoadingPlaceholder(mountEl)) {
            requestAnimationFrame(() => {
                if (done || token !== navigationToken) {
                    finish();
                    return;
                }
                window.scrollTo({ top: targetY, behavior: 'instant' });
                window.dispatchEvent(new CustomEvent('console:navigate'));
                finish();
            });
        }
    };

    if (mountEl) {
        mountEl.style.visibility = 'hidden';
    }
    activeScrollRestoreCleanup = finish;
    window.addEventListener('wheel', finish, { passive: true, once: true });
    window.addEventListener('touchstart', finish, { passive: true, once: true });

    requestAnimationFrame(() => {
        tryRestore();
        if (!done && mountEl) {
            if (typeof ResizeObserver !== 'undefined') {
                resizeObserver = new ResizeObserver(tryRestore);
                resizeObserver.observe(mountEl);
            }
            if (typeof MutationObserver !== 'undefined') {
                mutationObserver = new MutationObserver(tryRestore);
                mutationObserver.observe(mountEl, { childList: true, subtree: true });
            }
        }
    });

    timerId = setTimeout(() => {
        if (!done && token === navigationToken) {
            window.scrollTo({ top: targetY, behavior: 'instant' });
            window.dispatchEvent(new CustomEvent('console:navigate'));
        }
        finish();
    }, 2000);
}

function showLoadingIndicator(message = 'Loading view...') {
    const container = getContentContainer();
    if (!container) return;
    container.innerHTML = `
        <div class="console-loading-indicator mx-4 my-5 p-4 p-md-5 border rounded bg-light-subtle shadow-sm">
            <div class="d-flex flex-column align-items-center gap-4 text-muted">
                <div class="spinner-border" role="status"></div>
                <span class="loading-message"></span>
            </div>
        </div>
    `;
    const msgEl = container.querySelector('.loading-message');
    if (msgEl) {
        msgEl.textContent = message;
    }
}

function closeMobileSidebar() {
    if (window.innerWidth <= 992) {
        const sidebar = document.getElementById('sidebar');
        if (sidebar) {
            sidebar.classList.remove('show');
        }
        const overlay = document.getElementById('sidebar-overlay');
        if (overlay) {
            overlay.classList.remove('show');
        }
    }
}

function syncSidebar(routeId, meta) {
    const sidebar = document.getElementById('sidebar');
    if (!sidebar) return;

    sidebar.querySelectorAll('.nav-link.sub').forEach((el) => {
        el.classList.remove('active');
    });

    const targetLink = sidebar.querySelector(`a[data-spa-route="${routeId}"]`);
    if (targetLink) {
        targetLink.classList.add('active');
    }

    if (meta.group) {
        sidebar.querySelectorAll('.nav-group').forEach((groupEl) => {
            const collapseEl = groupEl.querySelector('.collapse');
            const toggleLink = groupEl.querySelector(':scope > .nav-link[data-bs-toggle="collapse"]');
            if (!collapseEl || !toggleLink) return;

            const isTargetGroup = collapseEl.id === meta.group;
            if (isTargetGroup) {
                toggleLink.classList.remove('collapsed');
                toggleLink.classList.add('active');
                toggleLink.setAttribute('aria-expanded', 'true');
                collapseEl.classList.add('show');
            } else {
                toggleLink.classList.remove('active');
            }
        });
    }
}

function syncBreadcrumb(meta) {
    const breadcrumb = document.querySelector('#header-bar nav[aria-label="breadcrumb"] ol.breadcrumb');
    if (!breadcrumb) return;

    const homeItem = breadcrumb.querySelector('li:first-child');
    breadcrumb.innerHTML = '';
    if (homeItem) {
        breadcrumb.appendChild(homeItem);
    }

    if (meta.groupLabel) {
        const groupLi = document.createElement('li');
        groupLi.className = 'breadcrumb-item';
        groupLi.textContent = meta.groupLabel;
        breadcrumb.appendChild(groupLi);
    }

    if (meta.title) {
        const titleLi = document.createElement('li');
        titleLi.className = 'breadcrumb-item active';
        titleLi.setAttribute('aria-current', 'page');
        titleLi.textContent = meta.title;
        breadcrumb.appendChild(titleLi);
    }
}

function syncShellUi(meta, routeId) {
    if (!meta) return;
    if (meta.title) {
        document.title = meta.title !== 'Aspectow Console'
            ? `${meta.title} - Aspectow Console`
            : 'Aspectow Console';
    }
    if (meta.style !== undefined) {
        const isPopup = document.body.classList.contains('popup');
        document.body.className = isPopup
            ? (meta.style ? `popup ${meta.style}` : 'popup')
            : (meta.style || '');
    }
    syncBreadcrumb(meta);
    syncSidebar(routeId, meta);
}

export async function navigateTo(url, options = {}) {
    const { pushHistory = true, replace = false, isInitialLoad = false, restoreScrollY = null } = options;
    if (!isInitialLoad) {
        closeMobileSidebar();
    }
    const parsedUrl = new URL(url, window.location.origin);
    const matched = matchRoute(parsedUrl.pathname);

    if (!matched) {
        window.location.href = parsedUrl.href;
        return;
    }

    const token = ++navigationToken;
    const { route, params } = matched;

    if (pushHistory && !isInitialLoad && !replace) {
        try {
            const currentState = (window.history.state && typeof window.history.state === 'object')
                ? window.history.state : {};
            window.history.replaceState({ ...currentState, scrollY: Math.round(window.scrollY) }, '');
        } catch {
            // ignore
        }
    }

    cleanupActiveApp();
    if (!isInitialLoad) {
        if (typeof restoreScrollY !== 'number' || restoreScrollY <= 0) {
            showLoadingIndicator(route.loadingMessage);
        }
        window.dispatchEvent(new CustomEvent('console:navigate'));
    }

    try {
        const mod = await import(route.module);
        if (token !== navigationToken) {
            return;
        }

        if (pushHistory) {
            const method = replace ? 'replaceState' : 'pushState';
            window.history[method]({ spaRoute: route.id }, '', parsedUrl.href);
        }

        syncShellUi(mod.meta, route.id);

        const mountEl = prepareMountContainer(isInitialLoad);
        if (!mountEl) {
            console.error('Content mount container not found.');
            return;
        }
        if (!isInitialLoad && typeof restoreScrollY === 'number' && restoreScrollY > 0) {
            mountEl.style.visibility = 'hidden';
        }

        const routeContext = {
            basePath: getBasePath(),
            pathname: parsedUrl.pathname,
            search: parsedUrl.search,
            query: Object.fromEntries(parsedUrl.searchParams.entries()),
            params
        };

        const cleanup = await mod.mount(mountEl, routeContext);
        if (token !== navigationToken) {
            if (typeof cleanup === 'function') {
                cleanup();
            }
            return;
        }
        activeCleanup = cleanup;
        observeMountReady(mountEl, token);

        if (!isInitialLoad) {
            if (typeof restoreScrollY === 'number') {
                scheduleScrollRestore(mountEl, restoreScrollY, token);
            } else if (pushHistory) {
                window.scrollTo({ top: 0, behavior: 'instant' });
                window.dispatchEvent(new CustomEvent('console:navigate'));
            }
        }
    } catch (err) {
        console.error(`Failed to load SPA route "${route.id}":`, err);
        const container = getContentContainer();
        if (container) {
            container.innerHTML = `
                <div class="alert alert-danger m-3" role="alert">
                    <i class="bi bi-exclamation-octagon-fill me-2"></i>
                    Failed to load view. Please try refreshing the page.
                </div>
            `;
        }
    }
}

export function navigateIfSpa(url, options = {}) {
    if (!url || !matchRoute(window.location.pathname)) {
        return false;
    }
    try {
        const parsedUrl = new URL(url, window.location.origin);
        if (parsedUrl.origin !== window.location.origin) {
            return false;
        }
        if (!matchRoute(parsedUrl.pathname)) {
            return false;
        }
        const sameLocation = (parsedUrl.pathname === window.location.pathname &&
            parsedUrl.search === window.location.search);
        navigateTo(parsedUrl.href, {
            pushHistory: !sameLocation,
            ...options
        });
        return true;
    } catch {
        return false;
    }
}

export function initConsoleShell() {
    document.addEventListener('click', (e) => {
        const link = e.target.closest('a[data-spa-route]');
        if (!link) return;
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || link.target === '_blank') {
            return;
        }
        // Only intercept SPA navigation when currently inside a managed SPA route.
        // Leaving legacy SSR pages (e.g. Monitoring, Vault, Users) triggers a full reload
        // so page-scoped scripts, timers, and WebSockets are cleanly released.
        if (!matchRoute(window.location.pathname)) {
            return;
        }
        const href = link.getAttribute('href');
        if (!href || href.startsWith('#') || href.startsWith('javascript:')) {
            return;
        }
        e.preventDefault();
        navigateTo(link.href, { pushHistory: true });
    });

    window.addEventListener('popstate', (e) => {
        const matched = matchRoute(window.location.pathname);
        if (matched) {
            const scrollY = (e.state && typeof e.state.scrollY === 'number') ? e.state.scrollY : null;
            navigateTo(window.location.href, { pushHistory: false, restoreScrollY: scrollY });
        } else {
            window.location.reload();
        }
    });

    if (matchRoute(window.location.pathname)) {
        navigateTo(window.location.href, { pushHistory: false, isInitialLoad: true });
    }
}

installAuthFetchInterceptor();
window.ConsoleShell = { navigateTo, navigateIfSpa };

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initConsoleShell);
} else {
    initConsoleShell();
}
