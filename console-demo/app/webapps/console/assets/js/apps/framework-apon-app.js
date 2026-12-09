import { createApp, ref, onMounted, onUnmounted } from 'vue';

export const meta = {
    title: 'APON Converter',
    group: 'tools-menu',
    groupLabel: 'Developer Tools',
    style: 'apon-page'
};

const APON_CDN_URL = 'https://cdn.jsdelivr.net/npm/apon@1.2.0/lib/apon.js';
let aponLoadPromise = null;

function ensureAponLoaded() {
    if (typeof window.APON !== 'undefined') {
        return Promise.resolve(window.APON);
    }
    if (aponLoadPromise) {
        return aponLoadPromise;
    }
    aponLoadPromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = APON_CDN_URL;
        script.async = true;
        script.onload = () => resolve(window.APON);
        script.onerror = () => {
            aponLoadPromise = null;
            reject(new Error('Failed to load APON library from CDN.'));
        };
        document.head.appendChild(script);
    });
    return aponLoadPromise;
}

const DEFAULT_APON = `# Sample APON structure
server: {
  name: Aspectow-Console
  port(int): 8082
  features: [
    Web
    Shell
    Cluster
  ]
}
description: (
  |APON (Aspectran Parameters Object Notation)
  |is a highly readable data format.
)`;

export function mount(container) {
    const app = createApp({
        setup() {
            const loading = ref(true);
            const loadError = ref('');
            const aponText = ref(DEFAULT_APON);
            const jsonText = ref('');
            const aponStyle = ref('PRETTY');
            const errorMessage = ref('');
            const toastEl = ref(null);
            let errorToast = null;

            const copiedTarget = ref('');
            let copyTimer = null;

            function showError(msg) {
                errorMessage.value = msg;
                if (errorToast) {
                    errorToast.show();
                }
            }

            function runParse() {
                if (typeof window.APON === 'undefined') return;
                try {
                    const parsed = window.APON.parse(aponText.value);
                    jsonText.value = JSON.stringify(parsed, null, 2);
                } catch (e) {
                    showError('APON Parse Error: ' + e.message);
                }
            }

            function runStringify() {
                if (typeof window.APON === 'undefined') return;
                try {
                    const obj = JSON.parse(jsonText.value);
                    aponText.value = window.APON.stringify(obj, { indent: '  ', style: aponStyle.value });
                } catch (e) {
                    showError('JSON Parse Error: ' + e.message);
                }
            }

            function clearAll() {
                aponText.value = '';
                jsonText.value = '';
            }

            function loadSample() {
                aponText.value = 'name: Sample,\nversion: 1.0,\nitems: [\n  { id: 1, val: A },\n  { id: 2, val: B }\n]';
                runParse();
            }

            function copyToClipboard(target) {
                const text = target === 'apon' ? aponText.value : jsonText.value;
                navigator.clipboard.writeText(text).then(() => {
                    copiedTarget.value = target;
                    if (copyTimer) {
                        clearTimeout(copyTimer);
                    }
                    copyTimer = setTimeout(() => {
                        copiedTarget.value = '';
                        copyTimer = null;
                    }, 2000);
                });
            }

            onMounted(async () => {
                try {
                    await ensureAponLoaded();
                    loading.value = false;
                    // Wait for DOM update before initializing toast & initial parse
                    setTimeout(() => {
                        if (toastEl.value && window.bootstrap) {
                            errorToast = new window.bootstrap.Toast(toastEl.value);
                        }
                        runParse();
                    }, 0);
                } catch (err) {
                    loadError.value = err.message || 'Failed to load APON library.';
                    loading.value = false;
                }
            });

            onUnmounted(() => {
                if (copyTimer) {
                    clearTimeout(copyTimer);
                    copyTimer = null;
                }
                if (errorToast && typeof errorToast.dispose === 'function') {
                    errorToast.dispose();
                    errorToast = null;
                }
            });

            return {
                loading,
                loadError,
                aponText,
                jsonText,
                aponStyle,
                errorMessage,
                toastEl,
                copiedTarget,
                runParse,
                runStringify,
                clearAll,
                loadSample,
                copyToClipboard
            };
        },
        template: `
            <div v-if="loading" class="d-flex justify-content-center align-items-center p-5 text-muted">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div> Loading APON Converter...
            </div>
            <div v-else-if="loadError" class="alert alert-danger m-3">
                <i class="bi bi-exclamation-triangle me-2"></i>{{ loadError }}
            </div>
            <div v-else>
                <div class="d-flex flex-column flex-sm-row justify-content-between align-items-md-start gap-3 mb-3">
                    <h3 class="fw-bold mb-0"><i class="bi bi-arrow-left-right me-2"></i> APON Converter</h3>
                    <div class="d-flex justify-content-end align-items-center gap-2">
                        <span class="small text-muted d-none d-md-inline">For detailed usage, refer to:</span>
                        <a href="https://aspectran.com/en/docs/guides/introduce-apon/" target="_blank" rel="noopener noreferrer" class="btn btn-outline-info btn-sm">
                            <i class="bi bi-book me-1"></i> APON Guide
                        </a>
                    </div>
                </div>

                <div class="row g-3">
                    <!-- APON Input -->
                    <div class="col-lg-5">
                        <div class="card shadow-sm overflow-hidden h-100">
                            <div class="card-header bg-body-tertiary d-flex justify-content-between align-items-center py-2">
                                <h6 class="mb-0 small fw-bold">APON</h6>
                                <button type="button" class="btn btn-sm btn-link p-0 text-secondary" @click="copyToClipboard('apon')" title="Copy APON">
                                    <i v-if="copiedTarget === 'apon'" class="bi bi-check-lg text-success"></i>
                                    <i v-else class="bi bi-clipboard"></i>
                                </button>
                            </div>
                            <div class="card-body d-flex flex-column p-0">
                                <textarea v-model="aponText" class="form-control converter-textarea border-0 rounded-0 p-3"
                                          spellcheck="false" placeholder="Enter APON text here..."></textarea>
                                <div class="p-3 bg-body-tertiary border-top">
                                    <button type="button" class="btn btn-primary btn-sm w-100" @click="runParse">
                                        Parse to JSON <i class="bi bi-arrow-right ms-1"></i>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Middle Action (Mobile only) -->
                    <div class="col-12 d-lg-none text-center">
                        <div class="action-arrow">
                            <i class="bi bi-arrow-down-up"></i>
                        </div>
                    </div>

                    <!-- JSON Output -->
                    <div class="col-lg-5">
                        <div class="card shadow-sm overflow-hidden h-100">
                            <div class="card-header bg-body-tertiary d-flex justify-content-between align-items-center py-2">
                                <h6 class="mb-0 small fw-bold">JSON</h6>
                                <button type="button" class="btn btn-sm btn-link p-0 text-secondary" @click="copyToClipboard('json')" title="Copy JSON">
                                    <i v-if="copiedTarget === 'json'" class="bi bi-check-lg text-success"></i>
                                    <i v-else class="bi bi-clipboard"></i>
                                </button>
                            </div>
                            <div class="card-body d-flex flex-column p-0">
                                <textarea v-model="jsonText" class="form-control converter-textarea border-0 rounded-0 p-3"
                                          spellcheck="false" placeholder="JSON output will appear here..."></textarea>
                                <div class="p-3 bg-body-tertiary border-top">
                                    <div class="row g-2">
                                        <div class="col-8">
                                            <select v-model="aponStyle" class="form-select form-select-sm">
                                                <option value="PRETTY">Style: PRETTY</option>
                                                <option value="SINGLE_LINE">Style: SINGLE_LINE</option>
                                                <option value="COMPACT">Style: COMPACT</option>
                                            </select>
                                        </div>
                                        <div class="col-4 text-end">
                                            <button type="button" class="btn btn-success btn-sm w-100 h-100" @click="runStringify">
                                                <i class="bi bi-arrow-left me-1"></i> APON
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Helper Sidebar -->
                    <div class="col-lg-2">
                        <div class="card shadow-sm mb-4">
                            <div class="card-header bg-body-tertiary">
                                <h6 class="mb-0 small fw-bold">Quick Tools</h6>
                            </div>
                            <div class="card-body p-2">
                                <button type="button" class="btn btn-sm btn-outline-secondary w-100 mb-2" @click="clearAll">
                                    <i class="bi bi-eraser me-1"></i> Clear All
                                </button>
                                <button type="button" class="btn btn-sm btn-outline-secondary w-100" @click="loadSample">
                                    <i class="bi bi-file-earmark-text me-1"></i> Load Sample
                                </button>
                            </div>
                        </div>
                        <div class="alert alert-info py-2 border-0 small" style="font-size: 0.75rem;">
                            <i class="bi bi-lightbulb-fill text-warning me-1"></i>
                            APON is used extensively in Aspectran for configuration and data exchange.
                        </div>
                    </div>
                </div>

                <!-- Error Alert (Floating) -->
                <div class="position-fixed bottom-0 end-0 p-3" style="z-index: 11">
                    <div ref="toastEl" class="toast align-items-center text-white bg-danger border-0" role="alert" aria-live="assertive" aria-atomic="true">
                        <div class="d-flex">
                            <div class="toast-body">{{ errorMessage }}</div>
                            <button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button>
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
