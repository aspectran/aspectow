/**
 * Aspectow Console Service Worker
 *
 * Implements caching strategies optimized for Hybrid App Shell & Thymeleaf SSR management consoles:
 * - External CDN assets: Stale-While-Revalidate
 * - Local App Shell & static assets (/assets/, JS, CSS, Fonts, Images): Network-First
 *   (ensures ES module & bundle versions always stay in sync with server-rendered HTML)
 * - HTML Pages: Network-First with redirect, no-store, and /auth/ guards
 * - Dynamic APIs, Commands, WebSockets, and Auth endpoints: Network-Only (never cached)
 */

const CACHE_NAME = 'aspectow-console-v40';
const NOTIF_IDB_NAME = 'aspectow-notification-db';
const NOTIF_IDB_STORE = 'push-state';
const NOTIF_IDB_LATEST_KEY = 'latest';
const NOTIF_IDB_NAV_KEY = 'pending-navigation';

// Pre-cached critical assets
const PRECACHE_URLS = [
    './manifest.webmanifest',
    './assets/icons/icon-192x192.png',
    './assets/icons/icon-512x512.png',
    'https://fonts.googleapis.com/css2?family=Open+Sans:ital,wght@0,400;0,700;1,400&display=swap',
    'https://cdn.jsdelivr.net/gh/aspectran/aspectran-assets@main/assets/img/aspectran-symbol.svg',
    'https://cdn.jsdelivr.net/gh/aspectran/aspectran-assets@main/assets/bootstrap@5.3.9/css/aspectran.css',
    'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.13.2/font/bootstrap-icons.min.css',
    'https://code.jquery.com/jquery-3.7.1.min.js',
    'https://cdn.jsdelivr.net/npm/bootstrap@5.3.9/dist/js/bootstrap.bundle.min.js',
    'https://cdn.jsdelivr.net/npm/chart.js@4.6.3/dist/chart.umd.min.js',
    'https://cdn.jsdelivr.net/npm/dayjs@1.11.23/dayjs.min.js',
    'https://cdn.jsdelivr.net/npm/dayjs@1.11.23/plugin/utc.js',
    'https://cdn.jsdelivr.net/npm/dayjs@1.11.23/plugin/localizedFormat.js',
    'https://cdn.jsdelivr.net/gh/aspectran/aspectran-assets@main/assets/countries/countries.js'
];

self.addEventListener('install', (event) => {
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => cache.addAll(PRECACHE_URLS))
            .then(() => self.skipWaiting())
            .catch((err) => {
                console.warn('[SW] Pre-caching warning:', err);
                return self.skipWaiting();
            })
    );
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.map((name) => {
                    if (name !== CACHE_NAME) {
                        return caches.delete(name);
                    }
                })
            );
        }).then(() => self.clients.claim())
    );
});

self.addEventListener('message', (event) => {
    if (!event.data) {
        return;
    }
    if (event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    } else if (event.data.type === 'CLEAR_HTML_CACHE') {
        event.waitUntil(clearHtmlCache());
    }
});

async function clearHtmlCache() {
    const cache = await caches.open(CACHE_NAME);
    const requests = await cache.keys();
    await Promise.all(
        requests.map(async (req) => {
            const res = await cache.match(req);
            if (!res) {
                return;
            }
            const contentType = (res.headers.get('content-type') || '').toLowerCase();
            if (contentType.includes('text/html') || req.mode === 'navigate') {
                await cache.delete(req);
            }
        })
    );
}

function isCacheableHtmlResponse(response) {
    if (!response || response.status !== 200 || response.redirected) {
        return false;
    }
    const cacheControl = (response.headers.get('cache-control') || '').toLowerCase();
    if (cacheControl.includes('no-store')) {
        return false;
    }
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    return contentType.includes('text/html');
}

self.addEventListener('fetch', (event) => {
    const request = event.request;
    const url = new URL(request.url);

    // Bypass non-GET requests, WebSocket connections, and service worker script itself
    if (request.method !== 'GET' || url.protocol.startsWith('ws') || url.pathname.endsWith('/sw.js')) {
        return;
    }

    // Clear cached session-bound HTML pages on logout and bypass caching
    if (url.pathname.includes('/auth/logout')) {
        event.waitUntil(clearHtmlCache());
        return;
    }

    // Bypass dynamic data endpoints (JSON/SSE responses and auth pages)
    const acceptHeader = request.headers.get('accept') || '';
    if (
        url.pathname.includes('/auth/') ||
        acceptHeader.includes('application/json') ||
        acceptHeader.includes('text/event-stream')
    ) {
        return;
    }

    // Strategy 1: External CDN assets -> Stale-While-Revalidate
    const isCdnAsset = (
        url.hostname.includes('jsdelivr.net') ||
        url.hostname.includes('jquery.com') ||
        url.hostname.includes('googleapis.com') ||
        url.hostname.includes('gstatic.com')
    );

    if (isCdnAsset) {
        event.respondWith(
            caches.open(CACHE_NAME).then((cache) => {
                return cache.match(request).then((cachedResponse) => {
                    const fetchPromise = fetch(request).then((networkResponse) => {
                        if (networkResponse && networkResponse.status === 200) {
                            cache.put(request, networkResponse.clone());
                        }
                        return networkResponse;
                    }).catch(() => cachedResponse);

                    return cachedResponse || fetchPromise;
                });
            })
        );
        return;
    }

    // Strategy 2: Local App Shell & static assets -> Network-First
    // Prevents HTML/JS version mismatch across deployments while preserving offline fallback
    const isLocalStaticAsset = (
        url.origin === self.location.origin && (
            url.pathname.includes('/assets/') ||
            /\.(?:css|js|woff2?|ttf|eot|svg|png|jpg|jpeg|gif|ico|webp)$/i.test(url.pathname)
        )
    );

    if (isLocalStaticAsset) {
        event.respondWith(
            fetch(request).then((networkResponse) => {
                if (networkResponse && networkResponse.status === 200 && !networkResponse.redirected) {
                    const responseClone = networkResponse.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(request, responseClone);
                    });
                }
                return networkResponse;
            }).catch(() => caches.match(request))
        );
        return;
    }

    // Strategy 3: HTML Page Navigation -> Network-First (realtime content first, fallback to cached shell)
    if (request.mode === 'navigate' || acceptHeader.includes('text/html')) {
        event.respondWith(
            fetch(request).then((networkResponse) => {
                if (isCacheableHtmlResponse(networkResponse)) {
                    const responseClone = networkResponse.clone();
                    caches.open(CACHE_NAME).then((cache) => {
                        cache.put(request, responseClone);
                    });
                }
                return networkResponse;
            }).catch(() => {
                return caches.match(request).then((cachedResponse) => {
                    return cachedResponse || caches.match('./');
                });
            })
        );
    }
});

// --- Web Push & Notification Handlers ---

function savePushStateToIdb(state, key = NOTIF_IDB_LATEST_KEY) {
    if (typeof indexedDB === 'undefined') {
        return Promise.resolve();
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
                try {
                    const tx = db.transaction(NOTIF_IDB_STORE, 'readwrite');
                    tx.objectStore(NOTIF_IDB_STORE).put(state, key);
                    tx.oncomplete = () => {
                        db.close();
                        resolve();
                    };
                    tx.onerror = () => {
                        db.close();
                        resolve();
                    };
                } catch (e) {
                    db.close();
                    resolve();
                }
            };
            request.onerror = () => resolve();
            request.onblocked = () => resolve();
        } catch (e) {
            resolve();
        }
    });
}

function updateAppBadge(unreadCount) {
    if (!self.navigator || typeof self.navigator.setAppBadge !== 'function') {
        return Promise.resolve();
    }
    if (typeof unreadCount === 'number' && !Number.isNaN(unreadCount)) {
        if (unreadCount > 0) {
            return self.navigator.setAppBadge(unreadCount)
                .catch((err) => console.warn('[SW] setAppBadge warning:', err));
        }
        if (typeof self.navigator.clearAppBadge === 'function') {
            return self.navigator.clearAppBadge()
                .catch((err) => console.warn('[SW] clearAppBadge warning:', err));
        }
        return Promise.resolve();
    }
    return self.navigator.setAppBadge()
        .catch((err) => console.warn('[SW] setAppBadge warning:', err));
}

self.addEventListener('push', (event) => {
    let data = {
        title: 'Aspectow Console',
        body: 'A new system notification has arrived.',
        icon: './assets/icons/icon-192x192.png',
        badge: './assets/icons/icon-192x192.png',
        targetUrl: './'
    };

    if (event.data) {
        try {
            data = Object.assign(data, event.data.json());
        } catch (e) {
            data.body = event.data.text();
        }
    }

    console.log('[SW] Push event received:', data);

    const options = {
        body: data.body,
        icon: data.icon,
        badge: data.badge,
        data: {
            targetUrl: data.targetUrl,
            notificationId: data.notificationId || null,
            timestamp: Date.now()
        },
        tag: data.tag || 'aspectow-notification',
        renotify: true,
        vibrate: [200, 100, 200]
    };

    const notifyPromise = self.registration.showNotification(data.title, options)
        .catch((err) => console.error('[SW] showNotification error:', err));

    const badgePromise = updateAppBadge(data.unreadCount);

    const idbPromise = savePushStateToIdb({
        type: 'PUSH_NOTIFICATION_RECEIVED',
        unreadCount: (typeof data.unreadCount === 'number') ? data.unreadCount : null,
        notificationId: data.notificationId || null,
        tag: data.tag || null,
        timestamp: Date.now()
    });

    const broadcastPromise = self.clients.matchAll({ type: 'window', includeUncontrolled: true })
        .then((clientList) => {
            const msg = {
                type: 'PUSH_NOTIFICATION_RECEIVED',
                data: data
            };
            for (const client of clientList) {
                client.postMessage(msg);
            }
        })
        .catch((err) => console.error('[SW] broadcast error:', err));

    event.waitUntil(Promise.all([notifyPromise, badgePromise, idbPromise, broadcastPromise]));
});

function resolveTargetUrl(targetUrl) {
    if (!targetUrl) {
        return self.registration.scope;
    }
    if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
        return targetUrl;
    }
    const scopeUrl = new URL(self.registration.scope);
    let scopePath = scopeUrl.pathname;
    if (!scopePath.endsWith('/')) {
        scopePath += '/';
    }
    const cleanTarget = targetUrl.replace(/^\.?\//, '');
    return new URL(cleanTarget, scopeUrl.origin + scopePath).href;
}

function markNotificationAsRead(notificationId, pendingIdbPromise) {
    if (!notificationId) {
        return Promise.resolve(null);
    }
    const readUrl = resolveTargetUrl('notification/read');
    const body = new URLSearchParams({ notificationId: String(notificationId) });
    return fetch(readUrl, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: body.toString()
    })
        .then((res) => (res.ok ? res.json() : null))
        .then((res) => {
            if (!res || !res.data || typeof res.data.unreadCount !== 'number') {
                return null;
            }
            const unreadCount = res.data.unreadCount;
            return updateAppBadge(unreadCount).then(() => unreadCount);
        })
        .then(async (unreadCount) => {
            if (typeof unreadCount !== 'number') {
                return null;
            }
            if (pendingIdbPromise) {
                await pendingIdbPromise;
            }
            const idbUpdate = savePushStateToIdb({
                type: 'UNREAD_COUNT_UPDATED',
                unreadCount: unreadCount,
                notificationId: notificationId,
                timestamp: Date.now()
            });
            const clientBroadcast = self.clients.matchAll({ type: 'window', includeUncontrolled: true })
                .then((clientList) => {
                    const msg = {
                        type: 'UNREAD_COUNT_UPDATED',
                        unreadCount: unreadCount
                    };
                    for (const client of clientList) {
                        client.postMessage(msg);
                    }
                });
            await Promise.all([idbUpdate, clientBroadcast]);
            return unreadCount;
        })
        .catch((err) => {
            console.warn('[SW] Failed to mark notification as read on click:', err);
            return null;
        });
}

function readPushStateFromIdb(key = NOTIF_IDB_LATEST_KEY) {
    if (typeof indexedDB === 'undefined') {
        return Promise.resolve(null);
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
                try {
                    if (!db.objectStoreNames.contains(NOTIF_IDB_STORE)) {
                        db.close();
                        resolve(null);
                        return;
                    }
                    const tx = db.transaction(NOTIF_IDB_STORE, 'readonly');
                    const getReq = tx.objectStore(NOTIF_IDB_STORE).get(key);
                    let result = null;
                    getReq.onsuccess = () => {
                        result = getReq.result || null;
                    };
                    tx.oncomplete = () => {
                        db.close();
                        resolve(result);
                    };
                    tx.onerror = () => {
                        db.close();
                        resolve(null);
                    };
                    tx.onabort = () => {
                        db.close();
                        resolve(null);
                    };
                } catch (e) {
                    db.close();
                    resolve(null);
                }
            };
            request.onerror = () => resolve(null);
            request.onblocked = () => resolve(null);
        } catch (e) {
            resolve(null);
        }
    });
}

function appendNotifReadParam(urlString, notificationId) {
    if (!notificationId) {
        return urlString;
    }
    try {
        const url = new URL(urlString);
        url.searchParams.set('_notifRead', String(notificationId));
        return url.href;
    } catch (e) {
        return urlString;
    }
}

function createNavigationId() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function navigateClientWithTimeout(client, url, timeoutMs = 1500) {
    if (!client || typeof client.navigate !== 'function') {
        return Promise.resolve(client);
    }
    let timer = null;
    const navPromise = Promise.resolve()
        .then(() => client.navigate(url))
        .then((navigatedClient) => navigatedClient || client)
        .catch(() => client);
    const timeoutPromise = new Promise((resolve) => {
        timer = setTimeout(() => resolve(client), timeoutMs);
    });
    return Promise.race([navPromise, timeoutPromise]).finally(() => {
        if (timer !== null) {
            clearTimeout(timer);
        }
    });
}

self.addEventListener('notificationclick', (event) => {
    event.notification.close();

    const data = event.notification.data || {};
    const targetUrl = data.targetUrl || './';
    const absoluteUrl = resolveTargetUrl(targetUrl);

    const resolveNotificationId = data.notificationId
        ? Promise.resolve(data.notificationId)
        : readPushStateFromIdb().then((record) => {
            if (record && record.type === 'PUSH_NOTIFICATION_RECEIVED' && record.notificationId) {
                return record.notificationId;
            }
            return null;
        });

    const openWindowPromise = resolveNotificationId.then((notificationId) => {
        const navigationUrl = appendNotifReadParam(absoluteUrl, notificationId);
        return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
            const matchedClient = clientList.find((client) => client.url && client.url.startsWith(self.location.origin));
            if (matchedClient) {
                const navigationId = createNavigationId();
                const navPayload = {
                    navigationId: navigationId,
                    targetUrl: absoluteUrl,
                    notificationId: notificationId || null,
                    timestamp: Date.now()
                };
                // Persist pending navigation to IndexedDB as an iOS WebKit fallback
                // because client.focus() / client.navigate() and postMessage can fail or be dropped when resuming a PWA
                const pendingNavPromise = savePushStateToIdb(navPayload, NOTIF_IDB_NAV_KEY);
                const focusPromise = (typeof matchedClient.focus === 'function')
                    ? matchedClient.focus().then((focused) => focused || matchedClient).catch(() => matchedClient)
                    : Promise.resolve(matchedClient);

                return Promise.all([pendingNavPromise, focusPromise]).then(([, activeClient]) => {
                    const shouldNavigate = Boolean(targetUrl && activeClient.url !== absoluteUrl);
                    const navAttemptPromise = shouldNavigate
                        ? navigateClientWithTimeout(activeClient, navigationUrl)
                        : Promise.resolve(activeClient);

                    return navAttemptPromise.then((targetClient) => {
                        const recipient = targetClient || activeClient;
                        if (recipient && typeof recipient.postMessage === 'function') {
                            recipient.postMessage({
                                type: 'NAVIGATE_TO_URL',
                                navigationId: navigationId,
                                targetUrl: absoluteUrl,
                                notificationId: notificationId || null,
                                timestamp: navPayload.timestamp
                            });
                        }
                        return recipient;
                    });
                });
            }
            if (self.clients.openWindow) {
                return self.clients.openWindow(navigationUrl);
            }
            return null;
        });
    }).catch(() => null);

    const markReadFlow = resolveNotificationId.then((notificationId) => {
        if (!notificationId) {
            return { notificationId: null, unreadCount: null };
        }
        const pendingIdbPromise = savePushStateToIdb({
            type: 'PENDING_READ',
            notificationId: notificationId,
            timestamp: Date.now()
        });
        return markNotificationAsRead(notificationId, pendingIdbPromise)
            .then((unreadCount) => ({ notificationId, unreadCount }));
    });

    event.waitUntil(
        Promise.all([openWindowPromise, markReadFlow]).then(([targetClient, result]) => {
            const { notificationId, unreadCount } = result || {};
            if (targetClient && typeof targetClient.postMessage === 'function') {
                if (typeof unreadCount === 'number') {
                    targetClient.postMessage({
                        type: 'UNREAD_COUNT_UPDATED',
                        unreadCount: unreadCount
                    });
                } else if (notificationId) {
                    targetClient.postMessage({
                        type: 'MARK_NOTIFICATION_READ',
                        notificationId: notificationId
                    });
                } else {
                    targetClient.postMessage({ type: 'REFRESH_UNREAD_COUNT' });
                }
            }
        })
    );
});
