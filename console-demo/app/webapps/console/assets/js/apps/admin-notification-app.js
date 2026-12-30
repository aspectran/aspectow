import { createApp, ref, reactive, onMounted, onUnmounted } from 'vue';
import { readSsrInitialState, getRelativeTimeInfo } from '@console/utils/console-utils.js';

export const meta = {
    title: 'Push & Notifications',
    group: 'admin-menu',
    groupLabel: 'System Settings',
    style: 'admin-notification-page'
};

function getErrorMessage(res, defaultMsg) {
    if (res && res.error) {
        if (typeof res.error === 'string') return res.error;
        if (res.error.message) return res.error.message;
        if (res.error.code) return res.error.code;
    }
    if (res && res.message) {
        return res.message;
    }
    return defaultMsg || 'An unexpected error occurred.';
}

function parseDevicePlatform(userAgent) {
    if (!userAgent) {
        return {
            icon: 'bi-question-circle',
            deviceType: 'Unknown',
            display: 'Unknown Device',
            raw: ''
        };
    }
    const ua = userAgent;
    let icon = 'bi-laptop';
    let deviceType = 'Desktop';
    let os = 'Unknown OS';
    let browser = 'Browser';

    const isTablet = /iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) ||
        (/Android/i.test(ua) && !/Mobile/i.test(ua)) ||
        (navigator.maxTouchPoints > 1 && /Macintosh/i.test(ua));

    const isMobile = !isTablet && /Mobile|Android|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);

    if (isTablet) {
        icon = 'bi-tablet';
        deviceType = 'Tablet';
    } else if (isMobile) {
        icon = 'bi-phone';
        deviceType = 'Mobile';
    }

    if (/iPhone/i.test(ua)) os = 'iOS (iPhone)';
    else if (/iPad/i.test(ua)) os = 'iPadOS';
    else if (/Android/i.test(ua)) {
        if (/SM-X|SM-T|Tab/i.test(ua)) os = 'Galaxy Tab';
        else os = isTablet ? 'Android Tablet' : 'Android';
    } else if (/Macintosh|Mac OS X/i.test(ua)) os = 'macOS';
    else if (/Windows NT 10.0/i.test(ua)) os = 'Windows 10/11';
    else if (/Windows NT/i.test(ua)) os = 'Windows';
    else if (/CrOS/i.test(ua)) os = 'Chrome OS';
    else if (/Linux/i.test(ua)) os = 'Linux';

    if (/Edg\//i.test(ua)) browser = 'Edge';
    else if (/Whale\//i.test(ua)) browser = 'Whale';
    else if (/SamsungBrowser\//i.test(ua)) browser = 'Samsung Internet';
    else if (/Chrome\//i.test(ua) && !/Chromium\//i.test(ua)) browser = 'Chrome';
    else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Opera|OPR\//i.test(ua)) browser = 'Opera';

    return {
        icon,
        deviceType,
        display: `${os} • ${browser}`,
        raw: ua
    };
}

function getServiceLabel(endpoint) {
    if (!endpoint) return 'WebPush';
    if (/fcm/i.test(endpoint)) return 'Google FCM';
    if (/apple/i.test(endpoint)) return 'Apple APNs';
    if (/mozilla/i.test(endpoint)) return 'Mozilla Autopush';
    return 'WebPush';
}

export function mount(container, routeContext = {}) {
    const basePath = routeContext.basePath || '';

    const app = createApp({
        setup() {
            const loading = ref(true);
            const loadError = ref('');

            const isSuperAdmin = ref(false);
            const webPushEnabled = ref(false);
            const vapidPublicKey = ref('');
            const vapidSubject = ref('');
            const vapidKeyCreatedAt = ref(null);

            const subscriptions = ref([]);
            const totalSubscriptions = ref(0);
            const userList = ref([]);
            const currentLocalEndpoint = ref(null);

            const copiedKey = ref(false);
            let copyTimer = null;

            // Test push
            const testForm = reactive({
                targetUserId: '',
                title: '[Admin Test] System Alert',
                message: 'This is an administrative test push notification from Aspectow Console.'
            });
            const sendingTest = ref(false);
            const testNoticeText = ref('');
            const testNoticeSuccess = ref(true);

            // Global Monitoring Alert Thresholds
            const thresholdForm = reactive({
                cpuThreshold: 85,
                memoryThreshold: 85
            });
            const savingThresholds = ref(false);
            const thresholdsNoticeText = ref('');
            const thresholdsNoticeSuccess = ref(true);

            // Subscriptions operations
            const refreshingSubs = ref(false);
            const pruningStale = ref(false);
            const pingingSubId = ref(null);

            // Regen Modal
            const regenModalEl = ref(null);
            let regenModal = null;
            const regenConfirmText = ref('');
            const regeneratingKey = ref(false);

            function applyState(data) {
                webPushEnabled.value = Boolean(data.webPushEnabled);
                vapidPublicKey.value = data.vapidPublicKey || '';
                vapidSubject.value = data.vapidSubject || '';
                vapidKeyCreatedAt.value = data.vapidKeyCreatedAt || null;
                subscriptions.value = Array.isArray(data.subscriptions) ? data.subscriptions : [];
                totalSubscriptions.value = data.totalSubscriptions ?? subscriptions.value.length;
                userList.value = Array.isArray(data.userList) ? data.userList : [];
                isSuperAdmin.value = Boolean(data.permissions && data.permissions.isSuperAdmin);
                thresholdForm.cpuThreshold = data.cpuThreshold ?? 85;
                thresholdForm.memoryThreshold = data.memoryThreshold ?? 85;
            }

            async function detectCurrentDeviceEndpoint() {
                if ('serviceWorker' in navigator) {
                    try {
                        const reg = await navigator.serviceWorker.ready;
                        const currentSub = await reg.pushManager.getSubscription();
                        currentLocalEndpoint.value = (currentSub && currentSub.endpoint) ? currentSub.endpoint : null;
                    } catch (e) {
                        console.debug('[NotificationAdmin] Unable to inspect local push subscription:', e);
                    }
                } else {
                    currentLocalEndpoint.value = null;
                }
            }

            async function loadInitialData() {
                loading.value = true;
                loadError.value = '';
                try {
                    await detectCurrentDeviceEndpoint();
                    const ssrState = readSsrInitialState();
                    if (ssrState && ssrState.permissions) {
                        applyState(ssrState);
                    } else {
                        const res = await fetch(`${basePath}/admin/notification/init`);
                        const json = await res.json();
                        if (json && json.success && json.data) {
                            applyState(json.data);
                        } else {
                            loadError.value = getErrorMessage(json, 'Failed to load notification settings.');
                        }
                    }
                } catch (err) {
                    console.error('Failed to load notification settings:', err);
                    loadError.value = 'Error occurred while loading notification settings.';
                } finally {
                    loading.value = false;
                }
            }

            function copyPublicKey() {
                if (!vapidPublicKey.value) return;
                navigator.clipboard.writeText(vapidPublicKey.value).then(() => {
                    copiedKey.value = true;
                    if (copyTimer) clearTimeout(copyTimer);
                    copyTimer = setTimeout(() => {
                        copiedKey.value = false;
                        copyTimer = null;
                    }, 2000);
                });
            }

            async function sendAdminTestPush() {
                const title = testForm.title.trim();
                const message = testForm.message.trim();
                if (!title || !message) {
                    alert('Please enter both title and message.');
                    return;
                }
                if (sendingTest.value) return;
                sendingTest.value = true;
                testNoticeText.value = '';

                try {
                    const body = new URLSearchParams();
                    if (testForm.targetUserId) body.append('targetUserId', String(testForm.targetUserId));
                    body.append('title', title);
                    body.append('message', message);

                    const res = await fetch(`${basePath}/admin/notification/test-push`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: body.toString()
                    });
                    const json = await res.json();
                    if (json && (json.success || json.status === 200)) {
                        const count = (json.data && json.data.sentCount) || 0;
                        testNoticeSuccess.value = true;
                        testNoticeText.value = `Sent successfully to ${count} device(s).`;
                    } else {
                        testNoticeSuccess.value = false;
                        testNoticeText.value = getErrorMessage(json, 'Failed to send test push.');
                    }
                } catch (err) {
                    testNoticeSuccess.value = false;
                    testNoticeText.value = 'Error: ' + err.message;
                } finally {
                    sendingTest.value = false;
                }
            }

            async function saveGlobalThresholds() {
                const cpu = Number(thresholdForm.cpuThreshold);
                const mem = Number(thresholdForm.memoryThreshold);
                if (!Number.isInteger(cpu) || cpu < 10 || cpu > 100 || !Number.isInteger(mem) || mem < 10 || mem > 100) {
                    thresholdsNoticeSuccess.value = false;
                    thresholdsNoticeText.value = 'Thresholds must be whole numbers between 10 and 100.';
                    return;
                }
                if (savingThresholds.value) return;
                savingThresholds.value = true;
                thresholdsNoticeText.value = '';

                try {
                    const body = new URLSearchParams({
                        cpuThreshold: String(cpu),
                        memoryThreshold: String(mem)
                    });
                    const res = await fetch(`${basePath}/admin/notification/save-thresholds`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: body.toString()
                    });
                    const json = await res.json();
                    if (json && (json.success || json.status === 200)) {
                        if (json.data) {
                            thresholdForm.cpuThreshold = json.data.cpuThreshold ?? cpu;
                            thresholdForm.memoryThreshold = json.data.memoryThreshold ?? mem;
                        }
                        thresholdsNoticeSuccess.value = true;
                        thresholdsNoticeText.value = 'Global thresholds saved.';
                    } else {
                        thresholdsNoticeSuccess.value = false;
                        thresholdsNoticeText.value = getErrorMessage(json, 'Failed to save global thresholds.');
                    }
                } catch (err) {
                    thresholdsNoticeSuccess.value = false;
                    thresholdsNoticeText.value = 'Error: ' + err.message;
                } finally {
                    savingThresholds.value = false;
                }
            }

            async function refreshSubscriptions() {
                if (refreshingSubs.value) return;
                refreshingSubs.value = true;
                try {
                    const [, res] = await Promise.all([
                        detectCurrentDeviceEndpoint(),
                        fetch(`${basePath}/admin/notification/subscriptions`)
                    ]);
                    const json = await res.json();
                    if (json && (json.success || json.status === 200)) {
                        const subs = (json.data && json.data.subscriptions) || [];
                        subscriptions.value = subs;
                        totalSubscriptions.value = (json.data && json.data.totalSubscriptions !== undefined)
                            ? json.data.totalSubscriptions : subs.length;
                    } else {
                        alert(getErrorMessage(json, 'Failed to refresh subscriptions.'));
                    }
                } catch (err) {
                    console.error('Failed to fetch subscriptions:', err);
                    alert('Error refreshing subscriptions: ' + err.message);
                } finally {
                    refreshingSubs.value = false;
                }
            }

            async function testSingleDevice(sub) {
                if (!sub || !sub.subscriptionId || pingingSubId.value) return;
                pingingSubId.value = sub.subscriptionId;
                try {
                    const body = new URLSearchParams({ subscriptionId: String(sub.subscriptionId) });
                    const res = await fetch(`${basePath}/admin/notification/test-device`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: body.toString()
                    });
                    const json = await res.json();
                    if (json && (json.success || json.status === 200)) {
                        const result = (json.data && json.data.result !== undefined) ? json.data.result : 1;
                        if (result === -1) {
                            alert('This device subscription was expired/invalid and has been automatically removed.');
                            await refreshSubscriptions();
                        } else {
                            alert('Ping notification sent to this device successfully!\nPlease check the device notification tray.');
                        }
                    } else {
                        alert(getErrorMessage(json, 'Failed to send ping notification.'));
                    }
                } catch (err) {
                    alert('Error sending ping: ' + err.message);
                } finally {
                    pingingSubId.value = null;
                }
            }

            async function deleteSubscription(sub) {
                if (!sub || !sub.subscriptionId) return;
                const targetEndpoint = sub.endpoint || null;
                const isCurrentDevice = Boolean(currentLocalEndpoint.value && targetEndpoint === currentLocalEndpoint.value);

                let confirmMsg = 'Are you sure you want to remove this device subscription?';
                if (isCurrentDevice) {
                    confirmMsg = 'Warning: This subscription belongs to your CURRENT browser device.\nAre you sure you want to remove it?';
                }
                if (!confirm(confirmMsg)) return;

                try {
                    const body = new URLSearchParams({ subscriptionId: String(sub.subscriptionId) });
                    const res = await fetch(`${basePath}/admin/notification/delete-subscription`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: body.toString()
                    });
                    const json = await res.json();
                    if (json && (json.success || json.status === 200)) {
                        subscriptions.value = subscriptions.value.filter(s => s.subscriptionId !== sub.subscriptionId);
                        totalSubscriptions.value = Math.max(0, totalSubscriptions.value - 1);

                        if (targetEndpoint && typeof window.NotificationClient !== 'undefined' && window.NotificationClient.removeRegisteredEndpoint) {
                            window.NotificationClient.removeRegisteredEndpoint(targetEndpoint);
                        }

                        if (targetEndpoint && 'serviceWorker' in navigator) {
                            try {
                                const reg = await navigator.serviceWorker.ready;
                                const currentSub = await reg.pushManager.getSubscription();
                                if (currentSub && currentSub.endpoint === targetEndpoint) {
                                    await currentSub.unsubscribe();
                                    if (typeof window.NotificationClient !== 'undefined' && window.NotificationClient.checkPushSubscriptionState) {
                                        window.NotificationClient.checkPushSubscriptionState();
                                    }
                                }
                            } catch (e) {
                                console.warn('Failed to unsubscribe local device:', e);
                            }
                        }
                    } else {
                        alert(getErrorMessage(json, 'Failed to delete subscription.'));
                    }
                } catch (err) {
                    alert('Error: ' + err.message);
                }
            }

            async function pruneStaleDevices() {
                const staleCount = subscriptions.value.filter(sub => {
                    const info = getRelativeTimeInfo(sub.lastActiveAt || sub.createdAt);
                    return info.daysDiff > 30;
                }).length;

                let msg = 'Are you sure you want to remove all device subscriptions inactive for more than 30 days?';
                if (staleCount > 0) {
                    msg = `Found ${staleCount} stale device(s) inactive for more than 30 days.\nDo you want to permanently remove them?`;
                }
                if (!confirm(msg)) return;

                pruningStale.value = true;
                try {
                    const body = new URLSearchParams({ days: '30' });
                    const res = await fetch(`${basePath}/admin/notification/prune-stale`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: body.toString()
                    });
                    const json = await res.json();
                    if (json && (json.success || json.status === 200)) {
                        const count = (json.data && json.data.prunedCount) || 0;
                        alert(`Successfully pruned ${count} stale device subscription(s).`);
                        await refreshSubscriptions();
                    } else {
                        alert(getErrorMessage(json, 'Failed to prune stale subscriptions.'));
                    }
                } catch (err) {
                    alert('Error: ' + err.message);
                } finally {
                    pruningStale.value = false;
                }
            }

            function ensureRegenModal() {
                if (!regenModal && regenModalEl.value && window.bootstrap) {
                    regenModal = new window.bootstrap.Modal(regenModalEl.value);
                }
                return regenModal;
            }

            function openRegenModal() {
                regenConfirmText.value = '';
                const modal = ensureRegenModal();
                if (modal) modal.show();
            }

            async function executeRegenerateKey() {
                if (regeneratingKey.value || regenConfirmText.value.trim() !== 'REGENERATE') return;
                regeneratingKey.value = true;
                try {
                    const res = await fetch(`${basePath}/admin/notification/regenerate-key`, {
                        method: 'POST'
                    });
                    const json = await res.json();
                    if (json && (json.success || json.status === 200)) {
                        alert('VAPID key pair regenerated successfully. The page will now reload.');
                        window.location.reload();
                    } else {
                        alert(getErrorMessage(json, 'Failed to regenerate key.'));
                        regeneratingKey.value = false;
                    }
                } catch (err) {
                    alert('Error: ' + err.message);
                    regeneratingKey.value = false;
                }
            }

            function enrichSubscription(sub) {
                const parsed = parseDevicePlatform(sub.userAgent || '');
                const createdInfo = getRelativeTimeInfo(sub.createdAt);
                const lastActiveInfo = getRelativeTimeInfo(sub.lastActiveAt || sub.createdAt);
                const isCurrentDevice = Boolean(currentLocalEndpoint.value && sub.endpoint === currentLocalEndpoint.value);
                const serviceLabel = getServiceLabel(sub.endpoint || '');
                return { parsed, createdInfo, lastActiveInfo, isCurrentDevice, serviceLabel };
            }

            onMounted(() => {
                loadInitialData();
            });

            onUnmounted(() => {
                if (copyTimer) {
                    clearTimeout(copyTimer);
                    copyTimer = null;
                }
                if (regenModal && typeof regenModal.dispose === 'function') {
                    regenModal.dispose();
                    regenModal = null;
                }
            });

            return {
                loading,
                loadError,
                isSuperAdmin,
                webPushEnabled,
                vapidPublicKey,
                vapidSubject,
                vapidKeyCreatedAt,
                subscriptions,
                totalSubscriptions,
                userList,
                copiedKey,
                testForm,
                sendingTest,
                testNoticeText,
                testNoticeSuccess,
                thresholdForm,
                savingThresholds,
                thresholdsNoticeText,
                thresholdsNoticeSuccess,
                refreshingSubs,
                pruningStale,
                pingingSubId,
                regenModalEl,
                regenConfirmText,
                regeneratingKey,
                formatUtcToLocal: getRelativeTimeInfo,
                copyPublicKey,
                sendAdminTestPush,
                saveGlobalThresholds,
                refreshSubscriptions,
                testSingleDevice,
                deleteSubscription,
                pruneStaleDevices,
                openRegenModal,
                executeRegenerateKey,
                enrichSubscription
            };
        },
        template: `
            <div v-if="!loading && loadError" class="alert alert-danger m-3">
                <i class="bi bi-exclamation-triangle me-2"></i>{{ loadError }}
            </div>
            <div v-else-if="!loading">
                <!-- Header -->
                <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-3 mb-3">
                    <div>
                        <div class="d-flex align-items-center gap-2 mb-1">
                            <h3 class="fw-bold mb-0"><i class="bi bi-broadcast-pin text-primary me-2"></i> Push &amp; Notifications</h3>
                        </div>
                        <p class="text-muted mb-0 small">RFC 8292 VAPID Infrastructure, Active Device Subscriptions &amp; Operational Diagnostics</p>
                    </div>
                    <div class="d-flex flex-wrap flex-md-column flex-sm-nowrap justify-content-end align-items-end gap-2">
                        <span class="badge"
                              :class="webPushEnabled ? 'bg-success-subtle text-success border border-success-subtle' : 'bg-secondary-subtle text-secondary border border-secondary-subtle'">
                            {{ webPushEnabled ? 'Web Push Active' : 'Web Push Inactive' }}
                        </span>
                        <span class="badge bg-primary-subtle text-primary border border-primary-subtle px-md-3 py-md-2 fw-semibold" id="badge-total-devices">
                            <i class="bi bi-phone me-1"></i> <span>{{ totalSubscriptions }}</span> Active Devices
                        </span>
                    </div>
                </div>

                <!-- Top Row: Infrastructure Status & Test Dispatcher -->
                <div class="row g-3 mb-4">
                    <!-- VAPID Key Infrastructure Card -->
                    <div class="col-lg-7">
                        <div class="card shadow-sm h-100">
                            <div class="card-header bg-body-tertiary d-flex flex-column flex-sm-row justify-content-between align-items-sm-center gap-2">
                                <span class="fw-bold"><i class="bi bi-shield-check text-success me-1"></i> VAPID Infrastructure Status</span>
                                <div class="d-flex flex-wrap flex-sm-nowrap justify-content-end gap-2">
                                    <button v-if="isSuperAdmin" class="btn btn-xs btn-outline-danger" type="button"
                                            @click="openRegenModal" title="Regenerate Key Pair in case of emergency">
                                        <i class="bi bi-arrow-repeat me-1"></i> Regenerate Keys
                                    </button>
                                </div>
                            </div>
                            <div class="card-body">
                                <div class="mb-3">
                                    <label class="form-label small fw-semibold text-muted text-uppercase mb-1" style="font-size: 0.75rem;">Public Key (Application Server Key - 65 Bytes Uncompressed P-256)</label>
                                    <div class="input-group input-group-sm">
                                        <input type="text" class="form-control font-monospace" :value="vapidPublicKey" readonly>
                                        <button class="btn btn-outline-secondary" type="button" @click="copyPublicKey" title="Copy to clipboard">
                                            <i class="bi" :class="copiedKey ? 'bi-check-lg text-success' : 'bi-clipboard'"></i>
                                        </button>
                                    </div>
                                </div>
                                <div class="row g-2 mb-2">
                                    <div class="col-sm-6">
                                        <div class="small text-muted text-uppercase fw-semibold" style="font-size: 0.7rem;">Contact Subject (RFC 8292 'sub')</div>
                                        <div class="fw-semibold text-body text-truncate">{{ vapidSubject || 'Not configured' }}</div>
                                        <div class="text-muted" style="font-size: 0.75rem;">Configured in notification-rules.xml</div>
                                    </div>
                                    <div class="col-sm-6">
                                        <div class="small text-muted text-uppercase fw-semibold" style="font-size: 0.7rem;">Key Issued Date</div>
                                        <div class="fw-semibold text-body">
                                            <span v-if="vapidKeyCreatedAt">{{ formatUtcToLocal(vapidKeyCreatedAt).fullTime }}</span>
                                            <span v-else class="text-muted">Dynamic runtime</span>
                                        </div>
                                        <div class="text-muted" style="font-size: 0.75rem;">Shared across all cluster nodes</div>
                                    </div>
                                </div>
                                <div class="alert alert-light border small text-muted mb-0 py-2 px-3 mt-3">
                                    <i class="bi bi-info-circle me-1 text-primary"></i>
                                    The VAPID key pair is synchronized cluster-wide via database table <code>asc_vapid_key</code> and backed up locally.
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Test Dispatcher Card -->
                    <div class="col-lg-5">
                        <div class="card shadow-sm h-100">
                            <div class="card-header bg-body-tertiary">
                                <span class="fw-bold"><i class="bi bi-send text-primary me-1"></i> Send Test Notification</span>
                            </div>
                            <div class="card-body">
                                <form @submit.prevent="sendAdminTestPush">
                                    <div class="mb-2">
                                        <label for="test-target-user" class="form-label small fw-semibold">Target User</label>
                                        <select class="form-select form-select-sm" id="test-target-user" v-model="testForm.targetUserId">
                                            <option value="">All Registered Devices (Broadcast Test)</option>
                                            <option v-for="u in userList" :key="u.userId" :value="u.userId">
                                                {{ u.username + (u.nickname ? ' (' + u.nickname + ')' : '') }}
                                            </option>
                                        </select>
                                    </div>
                                    <div class="mb-2">
                                        <label for="test-title" class="form-label small fw-semibold">Title</label>
                                        <input type="text" class="form-control form-control-sm" id="test-title" v-model="testForm.title">
                                    </div>
                                    <div class="mb-3">
                                        <label for="test-message" class="form-label small fw-semibold">Message</label>
                                        <textarea class="form-control form-control-sm" id="test-message" rows="2" v-model="testForm.message"></textarea>
                                    </div>
                                    <div class="d-flex justify-content-between align-items-center">
                                        <div class="small" :class="testNoticeText ? (testNoticeSuccess ? 'text-success' : 'text-danger') : 'text-muted'">
                                            {{ testNoticeText }}
                                        </div>
                                        <button class="btn btn-sm btn-primary px-3" type="submit" :disabled="sendingTest">
                                            <template v-if="sendingTest">
                                                <span class="spinner-border spinner-border-sm me-1"></span> Sending...
                                            </template>
                                            <template v-else>
                                                <i class="bi bi-send me-1"></i> Send Test
                                            </template>
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Middle Row: Global Monitoring Alert Thresholds -->
                <div class="card shadow-sm mb-4">
                    <div class="card-header bg-body-tertiary d-flex flex-column flex-sm-row justify-content-between align-items-sm-center gap-2">
                        <span class="fw-bold"><i class="bi bi-speedometer2 text-primary me-1"></i> Monitoring Alert Thresholds</span>
                        <span class="badge bg-info-subtle text-info-emphasis border border-info-subtle">Cluster-wide Global Policy</span>
                    </div>
                    <div class="card-body">
                        <form @submit.prevent="saveGlobalThresholds">
                            <div class="row g-3 align-items-end">
                                <div class="col-md-5">
                                    <label for="admin-cpu-threshold" class="form-label small fw-semibold">CPU Usage Alert Threshold (%)</label>
                                    <div class="input-group input-group-sm">
                                        <input type="number" class="form-control" id="admin-cpu-threshold" min="10" max="100"
                                               v-model.number="thresholdForm.cpuThreshold" :disabled="!isSuperAdmin || savingThresholds">
                                        <span class="input-group-text">% or higher</span>
                                    </div>
                                </div>
                                <div class="col-md-5">
                                    <label for="admin-mem-threshold" class="form-label small fw-semibold">Memory Usage Alert Threshold (%)</label>
                                    <div class="input-group input-group-sm">
                                        <input type="number" class="form-control" id="admin-mem-threshold" min="10" max="100"
                                               v-model.number="thresholdForm.memoryThreshold" :disabled="!isSuperAdmin || savingThresholds">
                                        <span class="input-group-text">% or higher</span>
                                    </div>
                                </div>
                                <div class="col-md-2 d-flex justify-content-md-end">
                                    <button v-if="isSuperAdmin" class="btn btn-sm btn-primary w-100" type="submit" :disabled="savingThresholds">
                                        <template v-if="savingThresholds">
                                            <span class="spinner-border spinner-border-sm me-1"></span> Saving...
                                        </template>
                                        <template v-else>
                                            <i class="bi bi-check-lg me-1"></i> Save
                                        </template>
                                    </button>
                                    <span v-else class="badge bg-secondary-subtle text-secondary border border-secondary-subtle py-2 w-100 text-center">
                                        Read-only
                                    </span>
                                </div>
                            </div>
                            <div class="d-flex flex-column flex-sm-row justify-content-between align-items-sm-center gap-2 mt-2">
                                <div class="form-text mt-0" style="font-size: 0.75rem;">
                                    Applies globally to all users subscribed to monitoring alerts. Fires once upon sustained violation, and once upon normal recovery.
                                </div>
                                <div v-if="thresholdsNoticeText" class="small text-nowrap" :class="thresholdsNoticeSuccess ? 'text-success' : 'text-danger'">
                                    {{ thresholdsNoticeText }}
                                </div>
                            </div>
                        </form>
                    </div>
                </div>

                <!-- Bottom Row: Subscribed Devices Table -->
                <div class="card shadow-sm overflow-hidden">
                    <div class="card-header bg-body-tertiary d-flex flex-column flex-sm-row justify-content-between align-items-sm-center gap-2">
                        <div>
                            <span class="fw-bold"><i class="bi bi-devices text-secondary me-1"></i> Active Device Subscriptions</span>
                            <span class="text-muted small ms-1" id="sub-count-text">({{ totalSubscriptions }} registered)</span>
                        </div>
                        <div class="d-flex flex-wrap flex-sm-nowrap justify-content-end align-items-center gap-2">
                            <button v-if="isSuperAdmin" type="button" class="btn btn-sm btn-outline-warning"
                                    @click="pruneStaleDevices" :disabled="pruningStale"
                                    title="Prune device subscriptions inactive for 30+ days">
                                <i class="bi bi-broom me-1"></i> Prune Inactive (30d+)
                            </button>
                            <button type="button" class="btn btn-sm btn-outline-secondary"
                                    @click="refreshSubscriptions" :disabled="refreshingSubs"
                                    title="Refresh subscriptions">
                                <span v-if="refreshingSubs" class="spinner-border spinner-border-sm me-1"></span>
                                <i v-else class="bi bi-arrow-clockwise me-1"></i> Refresh
                            </button>
                        </div>
                    </div>
                    <div class="table-responsive">
                        <table class="table table-hover text-nowrap align-middle mb-0" id="subscription-table">
                            <thead class="small text-uppercase text-muted">
                                <tr>
                                    <th class="ps-3" style="width: 50px;">ID</th>
                                    <th style="width: 170px;">User</th>
                                    <th>Device &amp; Platform</th>
                                    <th style="width: 220px;">Status &amp; Last Active</th>
                                    <th>Endpoint Service</th>
                                    <th style="width: 180px;">Subscribed</th>
                                    <th v-if="isSuperAdmin" class="text-end pe-3" style="width: 110px;">Action</th>
                                </tr>
                            </thead>
                            <tbody class="small">
                                <tr v-if="subscriptions.length === 0">
                                    <td :colspan="isSuperAdmin ? 7 : 6" class="text-center py-5 text-muted">
                                        <i class="bi bi-phone-vibrate fs-1 d-block mb-2 text-secondary opacity-50"></i>
                                        <span>No active device push subscriptions found.</span>
                                    </td>
                                </tr>
                                <template v-for="sub in subscriptions" :key="sub.subscriptionId">
                                    <tr v-for="info in [enrichSubscription(sub)]" :key="'inner-' + sub.subscriptionId">
                                        <td class="ps-3 text-muted">{{ sub.subscriptionId }}</td>
                                        <td>
                                            <div class="fw-semibold text-body">{{ sub.username || ('User #' + sub.userId) }}</div>
                                            <div v-if="sub.nickname" class="text-muted" style="font-size: 0.75rem;">{{ sub.nickname }}</div>
                                        </td>
                                        <td>
                                            <div class="d-flex align-items-center gap-2">
                                                <i class="bi fs-5 text-secondary" :class="info.parsed.icon"></i>
                                                <div>
                                                    <div class="fw-semibold text-body d-flex flex-column flex-md-row align-items-start align-items-md-center gap-1" style="font-size: 0.85rem;">
                                                        <span>{{ info.parsed.display }}</span>
                                                        <span v-if="info.isCurrentDevice" class="badge bg-success text-white" style="font-size: 0.65rem;" title="You are currently viewing from this device">
                                                            <i class="bi bi-check-circle-fill me-1"></i>This Device
                                                        </span>
                                                    </div>
                                                    <div class="d-none d-md-block text-muted text-truncate" style="font-size: 0.7rem; max-width: 280px;" :title="info.parsed.raw">
                                                        {{ info.parsed.raw || 'Unknown Client' }}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div class="d-flex align-items-center gap-2">
                                                <span v-if="info.lastActiveInfo.daysDiff <= 7" class="badge bg-success-subtle text-success border border-success-subtle">
                                                    <i class="bi bi-circle-fill me-1" style="font-size: 0.45rem;"></i>Active
                                                </span>
                                                <span v-else-if="info.lastActiveInfo.daysDiff <= 30" class="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle">
                                                    <i class="bi bi-circle-fill me-1" style="font-size: 0.45rem;"></i>Idle ({{ info.lastActiveInfo.relativeTime }})
                                                </span>
                                                <span v-else class="badge bg-danger-subtle text-danger border border-danger-subtle badge-stale-device"
                                                      :title="'Inactive for ' + info.lastActiveInfo.daysDiff + ' days'">
                                                    <i class="bi bi-exclamation-circle-fill me-1"></i>Stale ({{ info.lastActiveInfo.relativeTime }})
                                                </span>
                                                <span v-if="info.lastActiveInfo.relativeTime" class="text-body-secondary small fw-medium">
                                                    {{ info.lastActiveInfo.relativeTime }}
                                                </span>
                                            </div>
                                            <div class="mt-1 text-muted" style="font-size: 0.75rem;">
                                                <i class="bi bi-clock me-1"></i>{{ info.lastActiveInfo.fullTime }}
                                            </div>
                                        </td>
                                        <td>
                                            <span class="badge bg-secondary-subtle text-secondary-emphasis">{{ info.serviceLabel }}</span>
                                            <div class="d-none d-md-block mt-1 font-monospace text-muted text-truncate" style="font-size: 0.75rem; max-width: 280px;" :title="sub.endpoint">
                                                {{ sub.endpoint }}
                                            </div>
                                        </td>
                                        <td>
                                            <div class="d-flex align-items-center gap-2">
                                                <span v-if="info.createdInfo.relativeTime" class="text-body-secondary small fw-medium">
                                                    {{ info.createdInfo.relativeTime }}
                                                </span>
                                            </div>
                                            <div class="mt-1 text-muted" style="font-size: 0.75rem;">
                                                <i class="bi bi-clock me-1"></i>{{ info.createdInfo.fullTime }}
                                            </div>
                                        </td>
                                        <td v-if="isSuperAdmin" class="text-end pe-3 text-nowrap">
                                            <button class="btn btn-sm btn-outline-primary py-0 px-2 me-1" type="button"
                                                    @click="testSingleDevice(sub)" :disabled="pingingSubId === sub.subscriptionId"
                                                    title="Send test ping to this device">
                                                <span v-if="pingingSubId === sub.subscriptionId" class="spinner-border spinner-border-sm"></span>
                                                <i v-else class="bi bi-send"></i>
                                            </button>
                                            <button class="btn btn-sm btn-outline-danger py-0 px-2" type="button"
                                                    @click="deleteSubscription(sub)" title="Delete subscription">
                                                <i class="bi bi-trash"></i>
                                            </button>
                                        </td>
                                    </tr>
                                </template>
                            </tbody>
                        </table>
                    </div>
                </div>

                <!-- Emergency Key Regeneration Modal -->
                <div v-if="isSuperAdmin" class="modal fade" ref="regenModalEl" id="regenKeyModal" tabindex="-1" aria-labelledby="regenKeyModalLabel" aria-hidden="true">
                    <div class="modal-dialog modal-dialog-centered">
                        <div class="modal-content shadow border-danger">
                            <div class="modal-header bg-danger text-white">
                                <h5 class="modal-title" id="regenKeyModalLabel"><i class="bi bi-exclamation-triangle-fill me-2"></i> Regenerate VAPID Key Pair</h5>
                                <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Close"></button>
                            </div>
                            <div class="modal-body">
                                <div class="alert alert-danger small mb-3">
                                    <div class="fw-bold mb-1"><i class="bi bi-shield-slash me-1"></i> Critical Impact Warning:</div>
                                    Regenerating the VAPID key will <strong>immediately invalidate all existing device push subscriptions</strong>.
                                    Registered clients will fail to receive background OS alerts until each user opens the console to automatically re-subscribe with the new key.
                                </div>
                                <p class="small text-muted mb-3">
                                    Use this operation only if the current VAPID private key is suspected to be compromised or during intentional environment reset.
                                </p>
                                <div class="mb-3">
                                    <label for="regen-confirm-input" class="form-label small fw-semibold">
                                        Type <span class="badge bg-secondary font-monospace">REGENERATE</span> to confirm:
                                    </label>
                                    <input type="text" class="form-control form-control-sm font-monospace" id="regen-confirm-input"
                                           v-model="regenConfirmText" placeholder="REGENERATE" autocomplete="off">
                                </div>
                            </div>
                            <div class="modal-footer bg-body-tertiary">
                                <button type="button" class="btn btn-sm btn-secondary" data-bs-dismiss="modal">Cancel</button>
                                <button type="button" class="btn btn-sm btn-danger px-3"
                                        :disabled="regenConfirmText.trim() !== 'REGENERATE' || regeneratingKey"
                                        @click="executeRegenerateKey">
                                    <template v-if="regeneratingKey">
                                        <span class="spinner-border spinner-border-sm me-1"></span> Regenerating...
                                    </template>
                                    <template v-else>
                                        <i class="bi bi-arrow-repeat me-1"></i> Confirm &amp; Regenerate
                                    </template>
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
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
