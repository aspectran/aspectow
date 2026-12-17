/*
 * Copyright (c) 2026-present The Aspectran Project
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
 * Aspectow Console Notification & Web Push Client
 *
 * @version 4.5
 * @last-modified 2026-12-17
 */
const NotificationClient = (function () {
    let vapidPublicKey = null;
    let currentSetting = null;
    let globalThresholds = null;
    let userPermissions = null;
    let userRoles = null;
    let swRegistration = null;
    let webPushEnabled = true;
    let sseEnabled = false;
    let eventSource = null;
    let sseDisconnectTimer = null;
    let isModalOpen = false;
    let suppressSseHistoryRefreshUntil = 0;
    let unreadCount = 0;
    let hasNewNotification = false;
    let registeredEndpoints = null;
    let badgeSyncSeq = 0;
    let lastUnreadCountFetchTime = 0;
    const UNREAD_COUNT_THROTTLE_MS = 1500;
    const SSE_BACKGROUND_DISCONNECT_DELAY_MS = 20000;

    function getContextPath() {
        if (typeof CONTEXT_PATH !== 'undefined' && CONTEXT_PATH !== null) {
            return CONTEXT_PATH;
        }
        if (typeof window.CONTEXT_PATH !== 'undefined' && window.CONTEXT_PATH !== null) {
            return window.CONTEXT_PATH;
        }
        return '';
    }

    function urlB64ToUint8Array(base64String) {
        const padding = '='.repeat((4 - base64String.length % 4) % 4);
        const base64 = (base64String + padding)
            .replace(/-/g, '+')
            .replace(/_/g, '/');
        const rawData = window.atob(base64);
        const outputArray = new Uint8Array(rawData.length);
        for (let i = 0; i < rawData.length; ++i) {
            outputArray[i] = rawData.charCodeAt(i);
        }
        return outputArray;
    }

    // --- Badge & App Icon Synchronization ---

    function syncAppBadge(count) {
        if (typeof navigator === 'undefined' || typeof navigator.setAppBadge !== 'function') {
            return;
        }
        if (count > 0) {
            navigator.setAppBadge(count).catch(() => {});
        } else if (typeof navigator.clearAppBadge === 'function') {
            navigator.clearAppBadge().catch(() => {});
        }
    }

    function updateBadge(count) {
        badgeSyncSeq++;
        const newCount = typeof count === 'number' ? count : parseInt(count, 10) || 0;
        if (newCount > unreadCount) {
            hasNewNotification = true;
        }
        unreadCount = newCount;
        syncAppBadge(unreadCount);
        const badge = document.getElementById('notif-badge');
        if (!badge) return;
        if (unreadCount > 0) {
            badge.textContent = unreadCount > 99 ? '99+' : unreadCount;
            badge.classList.remove('d-none');
        } else {
            badge.textContent = '0';
            badge.classList.add('d-none');
        }
    }

    function refreshUnreadCount(force = false) {
        const now = Date.now();
        if (!force && (now - lastUnreadCountFetchTime) < UNREAD_COUNT_THROTTLE_MS) {
            return;
        }
        lastUnreadCountFetchTime = now;
        const requestSeq = ++badgeSyncSeq;
        const ctx = getContextPath();
        fetch(ctx + '/notification/count?_=' + now, { cache: 'no-store' })
            .then(res => res.json())
            .then(res => {
                if (requestSeq !== badgeSyncSeq) {
                    return;
                }
                if (res && res.data && typeof res.data.unreadCount !== 'undefined') {
                    updateBadge(res.data.unreadCount);
                }
            })
            .catch(() => {});
    }

    function animateBell() {
        const bellIcon = document.querySelector('#notif-btn i, [data-bs-target="#notificationModal"] i');
        if (bellIcon) {
            bellIcon.classList.add('text-danger');
            setTimeout(() => bellIcon.classList.remove('text-danger'), 1500);
        }
    }

    const NOTIF_IDB_NAME = 'aspectow-notification-db';
    const NOTIF_IDB_STORE = 'push-state';
    const NOTIF_IDB_LATEST_KEY = 'latest';
    const NOTIF_IDB_NAV_KEY = 'pending-navigation';
    const NAV_STORAGE_KEY = 'aspectow.lastNotifNavId';
    const RECENT_UNREAD_SYNC_WINDOW_MS = 30000;
    const RECENT_NAVIGATION_WINDOW_MS = 30000;
    const DUPLICATE_NOTIFICATION_WINDOW_MS = 15000;
    const recentNotificationKeys = new Map();
    let lastHandledIdbTimestamp = 0;
    let idbFollowUpTimer = null;
    const handledClickNotificationIds = new Set();
    const handledNavigationIds = new Set();

    function markClickedNotificationAsRead(notificationId) {
        if (!notificationId) {
            return;
        }
        const key = String(notificationId);
        if (handledClickNotificationIds.has(key)) {
            return;
        }
        handledClickNotificationIds.add(key);
        markRead(notificationId, null).catch(() => {
            handledClickNotificationIds.delete(key);
        });
    }

    // --- IndexedDB Push Sync (iOS WebKit Workaround) ---

    function withIdbStore(mode, operation, fallbackValue) {
        if (typeof indexedDB === 'undefined') {
            return Promise.resolve(fallbackValue);
        }
        return new Promise((resolve) => {
            try {
                const request = indexedDB.open(NOTIF_IDB_NAME, 1);
                request.onupgradeneeded = (event) => {
                    const db = event.target.result;
                    if (!db.objectStoreNames.contains(NOTIF_IDB_STORE)) {
                        db.createObjectStore(NOTIF_IDB_STORE);
                    }
                };
                request.onsuccess = (event) => {
                    const db = event.target.result;
                    let settled = false;
                    const finish = (value) => {
                        if (!settled) {
                            settled = true;
                            try {
                                db.close();
                            } catch (ignored) {
                            }
                            resolve(value);
                        }
                    };
                    try {
                        if (!db.objectStoreNames.contains(NOTIF_IDB_STORE)) {
                            finish(fallbackValue);
                            return;
                        }
                        const tx = db.transaction(NOTIF_IDB_STORE, mode);
                        const store = tx.objectStore(NOTIF_IDB_STORE);
                        let result = fallbackValue;
                        const req = operation(store);
                        if (req) {
                            req.onsuccess = () => {
                                result = (req.result !== undefined && req.result !== null) ? req.result : fallbackValue;
                            };
                        }
                        tx.oncomplete = () => finish(result);
                        tx.onerror = () => finish(fallbackValue);
                        tx.onabort = () => finish(fallbackValue);
                    } catch (e) {
                        finish(fallbackValue);
                    }
                };
                request.onerror = () => resolve(fallbackValue);
                request.onblocked = () => resolve(fallbackValue);
            } catch (e) {
                resolve(fallbackValue);
            }
        });
    }

    function readPushStateFromIdb(key = NOTIF_IDB_LATEST_KEY) {
        return withIdbStore('readonly', (store) => store.get(key), null);
    }

    function deletePushStateFromIdb(key) {
        return withIdbStore('readwrite', (store) => store.delete(key), undefined);
    }

    function hasHandledNavigation(navigationId) {
        if (!navigationId) {
            return false;
        }
        const key = String(navigationId);
        if (handledNavigationIds.has(key)) {
            return true;
        }
        try {
            return Boolean(window.sessionStorage && window.sessionStorage.getItem(NAV_STORAGE_KEY) === key);
        } catch (e) {
            return false;
        }
    }

    function markNavigationHandled(navigationId) {
        if (!navigationId) {
            return;
        }
        const key = String(navigationId);
        handledNavigationIds.add(key);
        try {
            if (window.sessionStorage) {
                window.sessionStorage.setItem(NAV_STORAGE_KEY, key);
            }
        } catch (e) {
        }
    }

    function normalizeUrlForComparison(urlString) {
        try {
            const parsed = new URL(urlString, window.location.origin);
            parsed.searchParams.delete('_notifRead');
            const search = parsed.searchParams.toString();
            return parsed.origin + parsed.pathname + (search ? '?' + search : '') + (parsed.hash || '');
        } catch (e) {
            return urlString;
        }
    }

    function isSameNavigationTarget(currentUrl, targetUrl) {
        if (!currentUrl || !targetUrl) {
            return false;
        }
        return normalizeUrlForComparison(currentUrl) === normalizeUrlForComparison(targetUrl);
    }

    function handleNavigationRequest(payload) {
        if (!payload || !payload.targetUrl) {
            return;
        }
        if (typeof payload.timestamp === 'number' &&
            (Date.now() - payload.timestamp) >= RECENT_NAVIGATION_WINDOW_MS) {
            deletePushStateFromIdb(NOTIF_IDB_NAV_KEY);
            return;
        }
        const navId = payload.navigationId ? String(payload.navigationId) : null;
        if (navId && hasHandledNavigation(navId)) {
            return;
        }
        if (navId) {
            markNavigationHandled(navId);
        }
        deletePushStateFromIdb(NOTIF_IDB_NAV_KEY);

        const resolvedTargetUrl = resolveTargetUrl(payload.targetUrl);
        if (!resolvedTargetUrl) {
            return;
        }
        if (isSameNavigationTarget(window.location.href, resolvedTargetUrl)) {
            hideModal();
            return;
        }
        navigateToTargetUrl(resolvedTargetUrl);
    }

    function pollIndexedDbPushState(initializeOnly) {
        readPushStateFromIdb(NOTIF_IDB_NAV_KEY).then((navRecord) => {
            if (navRecord && navRecord.targetUrl) {
                handleNavigationRequest(navRecord);
            }
        });
        readPushStateFromIdb(NOTIF_IDB_LATEST_KEY).then((record) => {
            if (!record || typeof record.timestamp !== 'number') {
                return;
            }
            if (initializeOnly) {
                if (record.timestamp > lastHandledIdbTimestamp) {
                    lastHandledIdbTimestamp = record.timestamp;
                }
                // Apply a very recent read-sync update written right around page launch (e.g. notificationclick)
                if (record.type === 'UNREAD_COUNT_UPDATED' &&
                    typeof record.unreadCount === 'number' &&
                    (Date.now() - record.timestamp) < RECENT_UNREAD_SYNC_WINDOW_MS) {
                    handleServiceWorkerMessage({
                        type: 'UNREAD_COUNT_UPDATED',
                        unreadCount: record.unreadCount
                    });
                } else if (record.type === 'PENDING_READ' &&
                    record.notificationId &&
                    (Date.now() - record.timestamp) < RECENT_UNREAD_SYNC_WINDOW_MS) {
                    markClickedNotificationAsRead(record.notificationId);
                }
                return;
            }
            if (record.timestamp <= lastHandledIdbTimestamp) {
                return;
            }
            lastHandledIdbTimestamp = record.timestamp;
            if (record.type === 'PUSH_NOTIFICATION_RECEIVED') {
                handleServiceWorkerMessage({
                    type: 'PUSH_NOTIFICATION_RECEIVED',
                    data: record
                });
            } else if (record.type === 'UNREAD_COUNT_UPDATED') {
                handleServiceWorkerMessage({
                    type: 'UNREAD_COUNT_UPDATED',
                    unreadCount: record.unreadCount
                });
            } else if (record.type === 'PENDING_READ' && record.notificationId) {
                markClickedNotificationAsRead(record.notificationId);
            }
        });
    }

    function refreshHistoryIfModalOpen() {
        if (!isModalOpen || Date.now() < suppressSseHistoryRefreshUntil) {
            return;
        }
        const modal = document.getElementById('notificationModal');
        if (modal && modal.classList.contains('show')) {
            loadHistory(true);
        }
    }

    function getNotificationDedupKey(payload) {
        if (!payload) {
            return '';
        }
        if (payload.notificationId !== undefined && payload.notificationId !== null && payload.notificationId !== '') {
            return 'id:' + String(payload.notificationId);
        }
        if (payload.tag) {
            return 'tag:' + payload.tag + ':' + (payload.unreadCount ?? '');
        }
        return '';
    }

    function isDuplicatePush(payload) {
        const key = getNotificationDedupKey(payload);
        if (!key) {
            return false;
        }
        const now = Date.now();
        for (const [existingKey, expiresAt] of recentNotificationKeys.entries()) {
            if (expiresAt <= now) {
                recentNotificationKeys.delete(existingKey);
            }
        }
        const existingExpiry = recentNotificationKeys.get(key);
        if (existingExpiry && existingExpiry > now) {
            return true;
        }
        recentNotificationKeys.set(key, now + DUPLICATE_NOTIFICATION_WINDOW_MS);
        return false;
    }

    // --- Service Worker Messaging, Foreground SSE & Lifecycle ---

    function applyIncomingNotification(payload, source) {
        if (isDuplicatePush(payload)) {
            return;
        }
        console.log(`[NotificationClient] Realtime notification received (${source}):`, payload);
        hasNewNotification = true;
        if (payload && typeof payload.unreadCount === 'number') {
            updateBadge(payload.unreadCount);
        } else {
            // Optimistically increment badge count immediately on arrival
            updateBadge(Math.max(1, unreadCount + 1));
            refreshUnreadCount();
        }
        animateBell();
        refreshHistoryIfModalOpen();
    }

    function applyUnreadCountUpdate(count) {
        if (typeof count === 'number') {
            updateBadge(count);
            if (count === 0) {
                hasNewNotification = false;
            }
        } else {
            refreshUnreadCount();
        }
        refreshHistoryIfModalOpen();
    }

    function parseSseJson(event) {
        if (!event || !event.data) {
            return null;
        }
        try {
            return JSON.parse(event.data);
        } catch (e) {
            return null;
        }
    }

    function isSseConnected() {
        return !!(sseEnabled && eventSource && eventSource.readyState === EventSource.OPEN);
    }

    function clearSseDisconnectTimer() {
        if (sseDisconnectTimer) {
            clearTimeout(sseDisconnectTimer);
            sseDisconnectTimer = null;
        }
    }

    function closeSse() {
        clearSseDisconnectTimer();
        if (eventSource) {
            try {
                eventSource.close();
            } catch (ignored) {
            }
            eventSource = null;
        }
    }

    function scheduleBackgroundSseDisconnect() {
        clearSseDisconnectTimer();
        if (!eventSource) {
            return;
        }
        sseDisconnectTimer = setTimeout(() => {
            sseDisconnectTimer = null;
            if (document.visibilityState === 'hidden') {
                closeSse();
            }
        }, SSE_BACKGROUND_DISCONNECT_DELAY_MS);
    }

    function connectSse() {
        if (!sseEnabled || typeof EventSource === 'undefined') {
            return;
        }
        clearSseDisconnectTimer();
        if (eventSource && eventSource.readyState !== EventSource.CLOSED) {
            return;
        }
        closeSse();

        const ctx = getContextPath();
        const source = new EventSource(ctx + '/notification/stream');
        eventSource = source;

        source.addEventListener('connected', (event) => {
            const payload = parseSseJson(event);
            if (payload && typeof payload.unreadCount === 'number') {
                updateBadge(payload.unreadCount);
                if (payload.unreadCount === 0) {
                    hasNewNotification = false;
                }
            }
        });

        source.addEventListener('notification', (event) => {
            const payload = parseSseJson(event);
            if (payload) {
                applyIncomingNotification(payload, 'sse');
            }
        });

        source.addEventListener('unread-count', (event) => {
            const payload = parseSseJson(event);
            applyUnreadCountUpdate(payload ? payload.unreadCount : undefined);
        });

        source.onerror = () => {
            if (eventSource === source && source.readyState === EventSource.CLOSED) {
                closeSse();
            }
        };
    }

    function handleServiceWorkerMessage(msg) {
        if (!msg) {
            return;
        }
        if (msg.type === 'PUSH_NOTIFICATION_RECEIVED') {
            applyIncomingNotification(msg.data, 'push');
        } else if (msg.type === 'UNREAD_COUNT_UPDATED') {
            applyUnreadCountUpdate(msg.unreadCount);
        } else if (msg.type === 'MARK_NOTIFICATION_READ') {
            if (msg.notificationId) {
                markClickedNotificationAsRead(msg.notificationId);
            }
        } else if (msg.type === 'NAVIGATE_TO_URL') {
            handleNavigationRequest(msg);
        } else if (msg.type === 'REFRESH_UNREAD_COUNT') {
            refreshUnreadCount(true);
        }
    }

    function bindLifecycleEvents() {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
                clearSseDisconnectTimer();
                const shouldSyncCount = !isSseConnected();
                if (sseEnabled && (!eventSource || eventSource.readyState === EventSource.CLOSED)) {
                    connectSse();
                }
                pollIndexedDbPushState(false);
                if (idbFollowUpTimer) {
                    clearTimeout(idbFollowUpTimer);
                }
                // Re-check shortly after becoming visible in case SW IDB write finishes right after wakeup
                idbFollowUpTimer = setTimeout(() => {
                    idbFollowUpTimer = null;
                    if (document.visibilityState === 'visible') {
                        pollIndexedDbPushState(false);
                    }
                }, 350);
                if (shouldSyncCount) {
                    refreshUnreadCount();
                }
            } else if (document.visibilityState === 'hidden') {
                if (idbFollowUpTimer) {
                    clearTimeout(idbFollowUpTimer);
                    idbFollowUpTimer = null;
                }
                scheduleBackgroundSseDisconnect();
            }
        });
        window.addEventListener('pageshow', (event) => {
            if (event.persisted) {
                if (sseEnabled && (!eventSource || eventSource.readyState === EventSource.CLOSED)) {
                    connectSse();
                }
                pollIndexedDbPushState(false);
                if (!isSseConnected()) {
                    refreshUnreadCount();
                }
            }
        });
        window.addEventListener('focus', () => {
            pollIndexedDbPushState(false);
            if (!isSseConnected()) {
                refreshUnreadCount();
            }
        });
        window.addEventListener('pagehide', closeSse);
        window.addEventListener('beforeunload', closeSse);

        // Moderate-interval local IndexedDB sync when foregrounded (zero network overhead; iOS WebKit workaround)
        setInterval(() => {
            if (document.visibilityState === 'visible') {
                pollIndexedDbPushState(false);
            }
        }, 3000);
    }

    function consumeNotifReadParam() {
        try {
            const url = new URL(window.location.href);
            const notifId = url.searchParams.get('_notifRead');
            if (notifId) {
                url.searchParams.delete('_notifRead');
                const cleanUrl = url.pathname + (url.search ? url.search : '') + (url.hash ? url.hash : '');
                if (window.history && typeof window.history.replaceState === 'function') {
                    window.history.replaceState(window.history.state, '', cleanUrl);
                }
                return notifId;
            }
        } catch (e) {
        }
        return null;
    }

    function init() {
        const notifBtn = document.getElementById('notif-btn');
        if (!notifBtn) {
            // Notification feature is not enabled or rendered on this page
            return;
        }

        const clickedNotifId = consumeNotifReadParam();

        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.addEventListener('message', (event) => {
                handleServiceWorkerMessage(event.data);
            });
            navigator.serviceWorker.ready
                .then((registration) => {
                    swRegistration = registration;
                })
                .catch((e) => {
                    console.warn('[NotificationClient] Service worker not ready:', e);
                });
        }

        pollIndexedDbPushState(true);
        bindLifecycleEvents();
        loadConfig();
        bindEvents();

        if (clickedNotifId) {
            markClickedNotificationAsRead(clickedNotifId);
        }
    }

    // --- Configuration & Push Subscription ---

    function loadConfig() {
        lastUnreadCountFetchTime = Date.now();
        const requestSeq = ++badgeSyncSeq;
        const ctx = getContextPath();
        return fetch(ctx + '/notification/config')
            .then(res => res.json())
            .then(res => {
                if (res && res.data) {
                    if (res.data.enabled === false) {
                        sseEnabled = false;
                        closeSse();
                        const notifBtn = document.getElementById('notif-btn');
                        if (notifBtn) notifBtn.classList.add('d-none');
                        return;
                    }
                    webPushEnabled = (res.data.webPushEnabled !== false);
                    sseEnabled = (res.data.sseEnabled === true);
                    vapidPublicKey = res.data.vapidPublicKey;
                    currentSetting = res.data.setting;
                    globalThresholds = res.data.thresholds || null;
                    if (res.data.permissions && Array.isArray(res.data.permissions)) {
                        userPermissions = new Set(res.data.permissions);
                    }
                    if (res.data.roles && Array.isArray(res.data.roles)) {
                        userRoles = new Set(res.data.roles);
                    }
                    if (res.data.registeredEndpoints && Array.isArray(res.data.registeredEndpoints)) {
                        registeredEndpoints = new Set(res.data.registeredEndpoints);
                    } else {
                        registeredEndpoints = new Set();
                    }
                    if (requestSeq === badgeSyncSeq) {
                        const count = res.data.unreadCount || 0;
                        updateBadge(count);
                        if (count === 0) {
                            hasNewNotification = false;
                        }
                    }
                    populateSettingsForm(currentSetting);
                    if (sseEnabled && document.visibilityState !== 'hidden') {
                        connectSse();
                    } else if (!sseEnabled) {
                        closeSse();
                    }
                }
            })
            .catch(err => {
                console.warn('[NotificationClient] Failed to load notification config:', err);
            });
    }

    function hasPermission(requiredPermission) {
        return (userPermissions && userPermissions.has(requiredPermission));
    }

    function hasRole(requiredRole) {
        return (userRoles && userRoles.has(requiredRole));
    }

    function populateSettingsForm(setting) {
        const cpuVal = document.getElementById('notif-cpu-threshold-val');
        const memVal = document.getElementById('notif-mem-threshold-val');
        if (cpuVal) cpuVal.textContent = (globalThresholds && globalThresholds.cpuThreshold) ? globalThresholds.cpuThreshold : 85;
        if (memVal) memVal.textContent = (globalThresholds && globalThresholds.memoryThreshold) ? globalThresholds.memoryThreshold : 85;

        if (setting) {
            const nodeChk = document.getElementById('notif-node-status');
            const schedChk = document.getElementById('notif-sched-fail');
            const buildChk = document.getElementById('notif-build-result');
            const secChk = document.getElementById('notif-security-alert');
            const cmdChk = document.getElementById('notif-cmd-finish');

            if (nodeChk) nodeChk.checked = setting.notifyNodeStatus === 'Y';
            if (schedChk) schedChk.checked = setting.notifySchedulerFail === 'Y';
            if (buildChk) buildChk.checked = setting.notifyBuildResult === 'Y';
            if (secChk) secChk.checked = setting.notifySecurityAlert === 'Y';
            if (cmdChk) cmdChk.checked = setting.notifyCommandFinish === 'Y';
        }

        applyPermissionFilters();
        checkPushSubscriptionState();
    }

    function applyPermissionFilters() {
        // Monitoring alert thresholds section (read-only global values)
        const thresholdsSec = document.getElementById('notif-thresholds-sec');
        const canViewMonitoring = hasPermission('MONITOR_VIEW') || hasPermission('MONITOR_CONTROL');
        if (thresholdsSec) {
            if (canViewMonitoring) {
                thresholdsSec.classList.remove('d-none');
            } else {
                thresholdsSec.classList.add('d-none');
            }
        }
        const thresholdsAdminLink = document.getElementById('notif-thresholds-admin-link');
        if (thresholdsAdminLink) {
            if (hasRole('SUPER_ADMIN') || hasRole('DEMO')) {
                thresholdsAdminLink.classList.remove('d-none');
            } else {
                thresholdsAdminLink.classList.add('d-none');
            }
        }

        // Notification event source items
        const eventItems = [
            { id: 'notif-item-node-status', chkId: 'notif-node-status', perm: 'MONITOR_VIEW' },
            { id: 'notif-item-sched-fail', chkId: 'notif-sched-fail', perm: 'NODE_MANAGE' },
            { id: 'notif-item-build-result', chkId: 'notif-build-result', perm: 'BUILD_VIEW' },
            { id: 'notif-item-security-alert', chkId: 'notif-security-alert', perm: 'USER_MANAGE' },
            { id: 'notif-item-cmd-finish', chkId: 'notif-cmd-finish', perm: 'COMMAND_EXECUTE' }
        ];

        let visibleCount = 0;
        eventItems.forEach(item => {
            const container = document.getElementById(item.id);
            const chk = document.getElementById(item.chkId);
            const allowed = hasPermission(item.perm);

            if (container) {
                if (allowed) {
                    container.classList.remove('d-none');
                    visibleCount++;
                } else {
                    container.classList.add('d-none');
                    if (chk) {
                        chk.checked = false;
                    }
                }
            }
        });

        // Notice when no event sources are available for this user's role
        const noEventsNotice = document.getElementById('notif-no-events-notice');
        if (noEventsNotice) {
            if (visibleCount === 0) {
                noEventsNotice.classList.remove('d-none');
            } else {
                noEventsNotice.classList.add('d-none');
            }
        }
    }

    async function checkPushSubscriptionState() {
        const toggle = document.getElementById('notif-push-toggle');
        const testBtn = document.getElementById('notif-test-btn');
        const permNotice = document.getElementById('notif-perm-notice');

        if (!webPushEnabled) {
            if (toggle) {
                toggle.checked = false;
                toggle.disabled = true;
            }
            if (testBtn) testBtn.disabled = true;
            if (permNotice) {
                permNotice.textContent = 'Web Push is disabled by corporate policy or firewall configuration. In-app notifications remain active.';
                permNotice.className = 'small text-warning mt-1';
                permNotice.classList.remove('d-none');
            }
            return;
        }

        if (!('Notification' in window) || !('PushManager' in window)) {
            if (toggle) toggle.disabled = true;
            if (permNotice) {
                permNotice.textContent = 'Web Push notifications are not supported by this browser.';
                permNotice.className = 'small text-danger mt-1';
                permNotice.classList.remove('d-none');
            }
            return;
        }

        if (Notification.permission === 'denied') {
            if (toggle) {
                toggle.checked = false;
                toggle.disabled = true;
            }
            if (testBtn) testBtn.disabled = true;
            if (permNotice) {
                permNotice.textContent = 'Browser notification permission is blocked. Please allow notifications in site settings.';
                permNotice.className = 'small text-danger mt-1';
                permNotice.classList.remove('d-none');
            }
            return;
        }

        if (swRegistration) {
            const sub = await swRegistration.pushManager.getSubscription();
            if (sub) {
                // Verify if this local subscription is still registered on the server for the current user
                if (registeredEndpoints !== null && !registeredEndpoints.has(sub.endpoint)) {
                    console.warn('[NotificationClient] Push subscription endpoint is not registered on server. Unsubscribing stale local subscription...');
                    try {
                        await sub.unsubscribe();
                    } catch (e) {
                        console.warn('[NotificationClient] Error unsubscribing stale subscription:', e);
                    }
                    if (toggle) toggle.checked = false;
                    if (testBtn) testBtn.disabled = true;
                    if (permNotice) permNotice.classList.add('d-none');
                    return;
                }

                // Verify if existing subscription matches current server VAPID public key
                if (vapidPublicKey && sub.options && sub.options.applicationServerKey) {
                    const currentKeyBytes = new Uint8Array(sub.options.applicationServerKey);
                    const expectedKeyBytes = urlB64ToUint8Array(vapidPublicKey);
                    let mismatch = (currentKeyBytes.length !== expectedKeyBytes.length);
                    if (!mismatch) {
                        for (let i = 0; i < currentKeyBytes.length; i++) {
                            if (currentKeyBytes[i] !== expectedKeyBytes[i]) {
                                mismatch = true;
                                break;
                            }
                        }
                    }
                    if (mismatch) {
                        console.warn('[NotificationClient] VAPID public key mismatch detected. Re-subscribing with updated key...');
                        try {
                            const oldEndpoint = sub.endpoint;
                            await sub.unsubscribe();
                            if (oldEndpoint) {
                                const formData = new URLSearchParams();
                                formData.append('endpoint', oldEndpoint);
                                const ctx = getContextPath();
                                await fetch(ctx + '/notification/unsubscribe', {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                                    body: formData
                                }).catch(() => {});
                            }
                            await handlePushToggle(true);
                            return;
                        } catch (reSubErr) {
                            console.error('[NotificationClient] Failed to re-subscribe after VAPID key mismatch:', reSubErr);
                        }
                    }
                }

                if (toggle) toggle.checked = true;
                if (testBtn) testBtn.disabled = false;
                if (permNotice) {
                    permNotice.textContent = 'Web Push notifications are active on this device.';
                    permNotice.className = 'small text-success mt-1';
                    permNotice.classList.remove('d-none');
                }
            } else {
                if (toggle) toggle.checked = false;
                if (testBtn) testBtn.disabled = true;
                if (permNotice) permNotice.classList.add('d-none');
            }
        }
    }

    async function handlePushToggle(enabled, silent = false) {
        if (!webPushEnabled) {
            if (!silent) alert('Web Push is disabled by corporate policy or firewall configuration.');
            checkPushSubscriptionState();
            return;
        }

        const testBtn = document.getElementById('notif-test-btn');
        const permNotice = document.getElementById('notif-perm-notice');

        if (!swRegistration) {
            swRegistration = await navigator.serviceWorker.ready;
        }

        if (enabled) {
            let permission = Notification.permission;
            if (permission !== 'granted') {
                if (silent) {
                    return;
                }
                permission = await Notification.requestPermission();
                if (permission !== 'granted') {
                    checkPushSubscriptionState();
                    return;
                }
            }

            if (!vapidPublicKey) {
                if (!silent) alert('Failed to retrieve VAPID Public Key.');
                return;
            }

            try {
                const sub = await swRegistration.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlB64ToUint8Array(vapidPublicKey)
                });

                const rawKey = sub.getKey ? sub.getKey('p256dh') : null;
                const rawAuth = sub.getKey ? sub.getKey('auth') : null;
                const p256dhKey = rawKey ? btoa(String.fromCharCode.apply(null, new Uint8Array(rawKey))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : '';
                const authKey = rawAuth ? btoa(String.fromCharCode.apply(null, new Uint8Array(rawAuth))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : '';

                const formData = new URLSearchParams();
                formData.append('endpoint', sub.endpoint);
                formData.append('p256dhKey', p256dhKey);
                formData.append('authKey', authKey);
                formData.append('userAgent', navigator.userAgent);

                const ctx = getContextPath();
                await fetch(ctx + '/notification/subscribe', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: formData
                });

                if (registeredEndpoints) {
                    registeredEndpoints.add(sub.endpoint);
                }

                const toggle = document.getElementById('notif-push-toggle');
                if (toggle) toggle.checked = true;
                if (currentSetting) currentSetting.pushEnabled = 'Y';
                if (testBtn) testBtn.disabled = false;
                if (permNotice) {
                    permNotice.textContent = 'Web Push notifications have been activated on this device.';
                    permNotice.className = 'small text-success mt-1';
                    permNotice.classList.remove('d-none');
                }
            } catch (err) {
                console.error('[NotificationClient] Failed to subscribe to push:', err);
                if (!silent) alert('Error subscribing to push notifications: ' + err.message);
                checkPushSubscriptionState();
            }
        } else {
            try {
                const sub = await swRegistration.pushManager.getSubscription();
                if (sub) {
                    const endpoint = sub.endpoint;
                    await sub.unsubscribe();

                    if (registeredEndpoints && endpoint) {
                        registeredEndpoints.delete(endpoint);
                    }

                    const formData = new URLSearchParams();
                    formData.append('endpoint', endpoint);
                    const ctx = getContextPath();
                    await fetch(ctx + '/notification/unsubscribe', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: formData
                    });
                }
                const toggle = document.getElementById('notif-push-toggle');
                if (toggle) toggle.checked = false;
                if (currentSetting) currentSetting.pushEnabled = 'N';
                if (testBtn) testBtn.disabled = true;
                if (permNotice) permNotice.classList.add('d-none');
            } catch (err) {
                console.error('[NotificationClient] Failed to unsubscribe from push:', err);
            }
        }
    }

    function saveSettings() {
        const form = document.getElementById('notif-settings-form');
        if (!form) return;

        const formData = new URLSearchParams();
        formData.append('pushEnabled', document.getElementById('notif-push-toggle').checked ? 'Y' : 'N');
        formData.append('notifyNodeStatus', document.getElementById('notif-node-status').checked ? 'Y' : 'N');
        formData.append('notifySchedulerFail', document.getElementById('notif-sched-fail').checked ? 'Y' : 'N');
        formData.append('notifyBuildResult', document.getElementById('notif-build-result').checked ? 'Y' : 'N');
        formData.append('notifySecurityAlert', document.getElementById('notif-security-alert').checked ? 'Y' : 'N');
        formData.append('notifyCommandFinish', document.getElementById('notif-cmd-finish').checked ? 'Y' : 'N');

        const ctx = getContextPath();
        fetch(ctx + '/notification/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: formData
        })
        .then(res => res.json())
        .then(res => {
            const saveBtn = document.getElementById('notif-save-btn');
            if (saveBtn) {
                const originHtml = saveBtn.innerHTML;
                saveBtn.innerHTML = '<i class="bi bi-check-lg"></i> Saved';
                saveBtn.classList.replace('btn-primary', 'btn-success');
                setTimeout(() => {
                    saveBtn.innerHTML = originHtml;
                    saveBtn.classList.replace('btn-success', 'btn-primary');
                }, 2000);
            }
        })
        .catch(err => {
            alert('Failed to save settings: ' + err.message);
        });
    }

    function loadHistory(silent = false) {
        const listContainer = document.getElementById('notif-history-list');
        const emptyNotice = document.getElementById('notif-history-empty');
        if (!listContainer) return Promise.resolve();

        const hasExistingItems = listContainer.children.length > 0 && !listContainer.querySelector('.spinner-border');
        if (!silent && !hasExistingItems) {
            listContainer.innerHTML = '<div class="text-center py-4 text-muted"><div class="spinner-border spinner-border-sm me-2"></div>Loading notifications...</div>';
            if (emptyNotice) emptyNotice.classList.add('d-none');
        }

        const ctx = getContextPath();
        return fetch(ctx + '/notification/history?limit=40')
            .then(res => res.json())
            .then(res => {
                const list = (res && res.data && res.data.history) || [];
                const latestUnreadCount = (res && res.data) ? res.data.unreadCount : 0;
                updateBadge(latestUnreadCount);

                if (list.length === 0) {
                    listContainer.innerHTML = '';
                    listContainer.classList.add('d-none');
                    if (emptyNotice) emptyNotice.classList.remove('d-none');
                    return;
                }

                listContainer.classList.remove('d-none');
                if (emptyNotice) emptyNotice.classList.add('d-none');

                const fragment = document.createDocumentFragment();
                list.forEach(item => {
                    const card = createNotificationCard(item);
                    fragment.appendChild(card);
                });
                if (typeof listContainer.replaceChildren === 'function') {
                    listContainer.replaceChildren(fragment);
                } else {
                    listContainer.innerHTML = '';
                    listContainer.appendChild(fragment);
                }
            })
            .catch(err => {
                if (!hasExistingItems) {
                    listContainer.innerHTML = '<div class="text-center py-4 text-danger">Failed to load notifications.</div>';
                }
            });
    }

    function createNotificationCard(item) {
        const isUnread = (item.readYn === 'N');
        const div = document.createElement('div');
        div.className = 'list-group-item list-group-item-action p-3 border-bottom rounded-0 notif-item ' + (isUnread ? 'list-group-item-primary' : '');
        div.style.cursor = 'pointer';

        let iconHtml = '<i class="bi bi-info-circle-fill text-primary fs-5"></i>';
        if (item.severity === 'CRITICAL') {
            iconHtml = '<i class="bi bi-exclamation-octagon-fill text-danger fs-5"></i>';
        } else if (item.severity === 'WARN') {
            iconHtml = '<i class="bi bi-exclamation-triangle-fill text-warning fs-5"></i>';
        } else if (item.severity === 'RESOLVED') {
            iconHtml = '<i class="bi bi-check-circle-fill text-success fs-5"></i>';
        }

        const timeInfo = (typeof getRelativeTimeInfo === 'function')
            ? getRelativeTimeInfo(item.createdAt)
            : {
                relativeTime: (typeof formatRelativeTime === 'function' ? formatRelativeTime(item.createdAt) : (typeof formatDateTime === 'function' ? formatDateTime(item.createdAt) : item.createdAt)),
                fullTime: (typeof formatDateTime === 'function' ? formatDateTime(item.createdAt) : item.createdAt)
            };
        const relativeTime = timeInfo.relativeTime || '-';
        const fullTime = timeInfo.fullTime || timeInfo.standardTime || relativeTime;

        div.innerHTML = `
            <div class="d-flex align-items-start gap-3">
                <div class="flex-shrink-0 mt-1">${iconHtml}</div>
                <div class="flex-grow-1 overflow-hidden">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                        <div class="d-flex align-items-center gap-1">
                            <span class="badge bg-secondary-subtle text-secondary-emphasis small">${escapeHtml(item.category)}</span>
                            ${isUnread ? '<span class="badge rounded-pill bg-primary" style="font-size: 0.6rem;">NEW</span>' : ''}
                        </div>
                        <div class="d-flex align-items-center gap-1">
                            <small class="text-muted" style="font-size: 0.75rem;" title="${escapeHtml(fullTime)}">${escapeHtml(relativeTime)}</small>
                            ${isUnread ? '<span class="bg-primary rounded-circle ms-1" style="width: 7px; height: 7px; display: inline-block;" title="Unread"></span>' : ''}
                        </div>
                    </div>
                    <div class="text-truncate mb-1 ${isUnread ? 'fw-bold text-body' : 'text-body-secondary'}" style="font-size: 0.9rem;">${escapeHtml(item.title)}</div>
                    <div class="small ${isUnread ? 'text-body-secondary' : 'text-muted'} text-break" style="font-size: 0.8rem; line-height: 1.4;">${escapeHtml(item.message)}</div>
                </div>
            </div>
        `;

        div.addEventListener('click', () => {
            markRead(item.notificationId, item.targetUrl);
        });

        return div;
    }

    let clearConfirmTimer = null;
    let clearConfirmPending = false;

    function resetClearButton() {
        if (clearConfirmTimer) {
            clearTimeout(clearConfirmTimer);
            clearConfirmTimer = null;
        }
        clearConfirmPending = false;
        const clearBtn = document.getElementById('notif-clear-history');
        if (clearBtn) {
            clearBtn.classList.remove('btn-danger');
            clearBtn.classList.add('btn-outline-danger');
            clearBtn.innerHTML = '<i class="bi bi-trash me-1"></i> <span class="d-none d-sm-inline-block">Clear</span>';
        }
    }

    function clearHistory() {
        const clearBtn = document.getElementById('notif-clear-history');
        if (clearBtn && !clearConfirmPending) {
            clearConfirmPending = true;
            clearBtn.classList.remove('btn-outline-danger');
            clearBtn.classList.add('btn-danger');
            clearBtn.innerHTML = '<i class="bi bi-exclamation-triangle me-1"></i> Confirm?';
            clearConfirmTimer = setTimeout(resetClearButton, 3500);
            return;
        }
        resetClearButton();

        hasNewNotification = false;
        updateBadge(0);
        suppressSseHistoryRefreshUntil = Date.now() + 1500;
        const ctx = getContextPath();
        fetch(ctx + '/notification/clear', { method: 'POST' })
            .then(res => {
                if (!res.ok) {
                    throw new Error('HTTP ' + res.status);
                }
                hasNewNotification = false;
                updateBadge(0);
                const listContainer = document.getElementById('notif-history-list');
                const emptyNotice = document.getElementById('notif-history-empty');
                if (listContainer) {
                    listContainer.innerHTML = '';
                    listContainer.classList.add('d-none');
                }
                if (emptyNotice) emptyNotice.classList.remove('d-none');
                setTimeout(hideModal, 500);
            })
            .catch(err => {
                refreshUnreadCount();
                alert('Failed to clear notification history: ' + err.message);
            });
    }

    function markRead(notificationId, targetUrl) {
        const resolvedTargetUrl = targetUrl ? resolveTargetUrl(targetUrl) : null;
        if (resolvedTargetUrl) {
            // Suppress SSE-triggered history re-fetches while closing the modal to navigate
            hideModal();
        }
        const formData = new URLSearchParams();
        if (notificationId) {
            formData.append('notificationId', notificationId);
        }

        const ctx = getContextPath();
        return fetch(ctx + '/notification/read', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: formData
        })
        .then(res => res.json())
        .then(res => {
            if (res && res.data) {
                updateBadge(res.data.unreadCount || 0);
                if ((res.data.unreadCount || 0) === 0) {
                    hasNewNotification = false;
                }
            }
            if (resolvedTargetUrl) {
                navigateToTargetUrl(resolvedTargetUrl);
                return;
            }
            if (notificationId) {
                loadHistory(true);
            }
        });
    }

    function markAllRead() {
        hasNewNotification = false;
        suppressSseHistoryRefreshUntil = Date.now() + 1500;
        // Optimistic UI update: instantly clear unread styling without flickering
        const listContainer = document.getElementById('notif-history-list');
        if (listContainer) {
            listContainer.querySelectorAll('.notif-item').forEach(card => {
                card.classList.remove('bg-primary-subtle', 'bg-opacity-10');
                const title = card.querySelector('.fw-bold');
                if (title) {
                    title.classList.remove('fw-bold', 'text-body');
                    title.classList.add('text-body-secondary');
                }
                const msg = card.querySelector('.small.text-body-secondary');
                if (msg) {
                    msg.classList.remove('text-body-secondary');
                    msg.classList.add('text-muted');
                }
                const newBadge = card.querySelector('.badge.bg-primary');
                if (newBadge) newBadge.remove();
                const unreadDot = card.querySelector('.bg-primary.rounded-circle');
                if (unreadDot) unreadDot.remove();
            });
        }
        updateBadge(0);

        markRead(null, null)
            .then(() => {
                loadHistory(true);
            })
            .catch(() => {});
    }

    function resolveTargetUrl(targetUrl) {
        if (!targetUrl) return null;
        if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
            return targetUrl;
        }
        const ctx = getContextPath();
        const cleanTarget = targetUrl.replace(/^\.?\//, '');
        if (!cleanTarget) {
            return ctx ? ctx + '/' : '/';
        }
        return (ctx ? ctx + '/' : '/') + cleanTarget;
    }

    function navigateToTargetUrl(url) {
        hideModal();
        if (window.ConsoleShell && typeof window.ConsoleShell.navigateIfSpa === 'function') {
            if (window.ConsoleShell.navigateIfSpa(url)) {
                return;
            }
        }
        window.location.href = url;
    }

    function escapeHtml(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function sendTestNotification() {
        const testBtn = document.getElementById('notif-test-btn');
        if (testBtn) {
            testBtn.disabled = true;
            testBtn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span> Sending...';
        }

        const ctx = getContextPath();
        fetch(ctx + '/notification/test', { method: 'POST' })
            .then(res => res.json())
            .then(res => {
                const count = res && res.data ? res.data.sentCount : 0;
                alert(`Test push notification sent (notified devices: ${count}).\nPlease check your browser/system notification tray.`);
                loadHistory();
            })
            .catch(err => {
                alert('Error sending test notification: ' + err.message);
            })
            .finally(() => {
                if (testBtn) {
                    testBtn.disabled = false;
                    testBtn.innerHTML = '<i class="bi bi-send me-1"></i> Send Test Notification';
                }
            });
    }

    function activateHistoryTab() {
        const historyTabBtn = document.getElementById('notif-history-tab');
        if (!historyTabBtn) return;
        if (typeof bootstrap !== 'undefined' && bootstrap.Tab) {
            const tabInstance = bootstrap.Tab.getOrCreateInstance(historyTabBtn);
            tabInstance.show();
        } else {
            historyTabBtn.click();
        }
    }

    function hideModal() {
        isModalOpen = false;
        const modalEl = document.getElementById('notificationModal');
        if (modalEl) {
            if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                const modalInstance = bootstrap.Modal.getInstance(modalEl);
                if (modalInstance) {
                    modalInstance.hide();
                    return;
                }
            }
            const closeBtn = modalEl.querySelector('[data-bs-dismiss="modal"]');
            if (closeBtn) {
                closeBtn.click();
            }
        }
    }

    function bindEvents() {
        const modal = document.getElementById('notificationModal');
        if (modal) {
            modal.addEventListener('show.bs.modal', () => {
                isModalOpen = true;
                resetClearButton();
                if (hasNewNotification || unreadCount > 0) {
                    activateHistoryTab();
                    hasNewNotification = false;
                }
                loadHistory();
                loadConfig().then(() => checkPushSubscriptionState());
            });
            modal.addEventListener('hide.bs.modal', () => {
                isModalOpen = false;
            });
            modal.addEventListener('hidden.bs.modal', () => {
                isModalOpen = false;
                resetClearButton();
            });
        }

        const pushToggle = document.getElementById('notif-push-toggle');
        if (pushToggle) {
            pushToggle.addEventListener('change', (e) => {
                handlePushToggle(e.target.checked);
            });
        }

        const saveBtn = document.getElementById('notif-save-btn');
        if (saveBtn) {
            saveBtn.addEventListener('click', saveSettings);
        }

        const markAllBtn = document.getElementById('notif-mark-all-read');
        if (markAllBtn) {
            markAllBtn.addEventListener('click', markAllRead);
        }

        const clearBtn = document.getElementById('notif-clear-history');
        if (clearBtn) {
            clearBtn.addEventListener('click', clearHistory);
        }

        const testBtn = document.getElementById('notif-test-btn');
        if (testBtn) {
            testBtn.addEventListener('click', sendTestNotification);
        }
        const thresholdsAdminLink = document.getElementById('notif-thresholds-admin-link');
        if (thresholdsAdminLink) {
            thresholdsAdminLink.addEventListener('click', hideModal);
        }
    }

    function removeRegisteredEndpoint(endpoint) {
        if (registeredEndpoints && endpoint) {
            registeredEndpoints.delete(endpoint);
        }
    }

    return {
        init: init,
        hideModal: hideModal,
        closeModal: hideModal,
        loadHistory: loadHistory,
        markAllRead: markAllRead,
        clearHistory: clearHistory,
        sendTestNotification: sendTestNotification,
        activateHistoryTab: activateHistoryTab,
        checkPushSubscriptionState: checkPushSubscriptionState,
        removeRegisteredEndpoint: removeRegisteredEndpoint
    };
})();

document.addEventListener('DOMContentLoaded', () => {
    NotificationClient.init();
});
