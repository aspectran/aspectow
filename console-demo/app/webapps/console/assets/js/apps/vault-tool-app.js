import { createApp, ref, reactive, onMounted, onUnmounted } from 'vue';
import { readSsrInitialState } from '@console/utils/console-utils.js';

export const meta = {
    title: 'Vault Tool',
    group: 'tools-menu',
    groupLabel: 'Developer Tools',
    style: 'vault-tool-page'
};

const HISTORY_KEY = 'vault_tool_history';

function loadHistoryFromStorage() {
    try {
        const raw = localStorage.getItem(HISTORY_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

export function mount(container, routeContext = {}) {
    const basePath = routeContext.basePath || '';

    const app = createApp({
        setup() {
            const loading = ref(true);
            const loadError = ref('');
            const submitting = ref(false);

            const algorithms = ref([]);
            const form = reactive({
                algorithm: '',
                password: '',
                salt: '',
                mode: 'encrypt',
                text: ''
            });
            const showPassword = ref(false);

            const resultText = ref('');
            const hasResult = ref(false);
            const copied = ref(false);
            let copyTimer = null;

            const history = ref([]);

            function applyState(state) {
                algorithms.value = Array.isArray(state.algorithms) ? state.algorithms : [];
                if (state.defaultAlgorithm && algorithms.value.includes(state.defaultAlgorithm)) {
                    form.algorithm = state.defaultAlgorithm;
                } else if (algorithms.value.length > 0) {
                    form.algorithm = algorithms.value[0];
                }
            }

            async function loadInitialData() {
                loading.value = true;
                loadError.value = '';
                try {
                    const ssrState = readSsrInitialState();
                    if (ssrState && Array.isArray(ssrState.algorithms)) {
                        applyState(ssrState);
                    } else {
                        const res = await fetch(`${basePath}/vault/tool/init`);
                        const json = await res.json();
                        if (json && json.success && json.data) {
                            applyState(json.data);
                        } else {
                            loadError.value = (json && json.error && json.error.message)
                                ? json.error.message
                                : 'Failed to load Vault Tool configuration.';
                        }
                    }
                } catch (err) {
                    console.error('Failed to load Vault Tool:', err);
                    loadError.value = 'Error occurred while loading Vault Tool.';
                } finally {
                    loading.value = false;
                }
            }

            function addToHistory(item) {
                const updated = [item, ...history.value];
                if (updated.length > 20) {
                    updated.length = 20;
                }
                history.value = updated;
                localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
            }

            async function executeTool() {
                if (submitting.value) return;
                submitting.value = true;
                try {
                    const body = new URLSearchParams({
                        algorithm: form.algorithm,
                        password: form.password,
                        salt: form.salt,
                        mode: form.mode,
                        text: form.text
                    });
                    const res = await fetch(`${basePath}/vault/tool/execute`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
                        },
                        body: body.toString()
                    });
                    const json = await res.json();
                    if (json && json.success) {
                        resultText.value = json.data ?? '';
                        hasResult.value = true;
                        copied.value = false;
                        addToHistory({
                            time: new Date().toLocaleTimeString(),
                            mode: form.mode,
                            algorithm: form.algorithm,
                            password: form.password,
                            salt: form.salt,
                            input: form.text,
                            output: resultText.value
                        });
                    } else {
                        let msg = (json && json.error && json.error.message) ? json.error.message : 'Unknown error';
                        if (msg.includes('salt larger than set')) {
                            msg = 'The provided salt is too short for the selected algorithm.\n(AES-based: min 16 chars, Legacy: min 8 chars)';
                        }
                        alert('Error: ' + msg);
                    }
                } catch {
                    alert('System error occurred');
                } finally {
                    submitting.value = false;
                }
            }

            function restoreFromHistory(index) {
                const item = history.value[index];
                if (!item) return;
                form.algorithm = item.algorithm || form.algorithm;
                form.password = item.password || '';
                form.salt = item.salt || '';
                form.text = item.input || '';
                form.mode = item.mode === 'decrypt' ? 'decrypt' : 'encrypt';
                resultText.value = item.output || '';
                hasResult.value = true;
                copied.value = false;
            }

            function clearHistory() {
                if (confirm('Clear all execution history?')) {
                    localStorage.removeItem(HISTORY_KEY);
                    history.value = [];
                }
            }

            function copyResult() {
                if (!resultText.value) return;
                navigator.clipboard.writeText(resultText.value).then(() => {
                    copied.value = true;
                    if (copyTimer) {
                        clearTimeout(copyTimer);
                    }
                    copyTimer = setTimeout(() => {
                        copied.value = false;
                        copyTimer = null;
                    }, 2000);
                });
            }

            onMounted(() => {
                history.value = loadHistoryFromStorage();
                loadInitialData();
            });

            onUnmounted(() => {
                if (copyTimer) {
                    clearTimeout(copyTimer);
                    copyTimer = null;
                }
            });

            return {
                basePath,
                loading,
                loadError,
                submitting,
                algorithms,
                form,
                showPassword,
                resultText,
                hasResult,
                copied,
                history,
                executeTool,
                restoreFromHistory,
                clearHistory,
                copyResult
            };
        },
        template: `
            <div v-if="loading" class="d-flex justify-content-center align-items-center p-5 text-muted">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div> Loading Vault Tool...
            </div>
            <div v-else-if="loadError" class="alert alert-danger m-3">
                <i class="bi bi-exclamation-triangle me-2"></i>{{ loadError }}
            </div>
            <div v-else>
                <div class="d-flex flex-column flex-sm-row justify-content-between align-items-md-start gap-3 mb-3">
                    <h3 class="fw-bold mb-0"><i class="bi bi-tools me-2"></i> Vault Tool</h3>
                    <div class="d-flex flex-wrap justify-content-end align-items-center gap-2">
                        <span class="small text-muted d-none d-md-inline">For detailed usage, refer to:</span>
                        <a href="https://aspectran.com/en/docs/guides/practical-guide-to-pbe-token-based-authentication/" target="_blank" rel="noopener noreferrer" class="btn btn-outline-info btn-sm">
                            <i class="bi bi-book me-1"></i> User Guide
                        </a>
                        <a :href="basePath + '/vault/'" data-spa-route="vault-list" class="btn btn-outline-secondary btn-sm">
                            <i class="bi bi-arrow-left me-1"></i> Back to Management
                        </a>
                    </div>
                </div>

                <div class="row g-3">
                    <div class="col-lg-5">
                        <div class="card shadow-sm overflow-hidden">
                            <div class="card-header bg-body-tertiary">
                                <h6 class="mb-0 small fw-bold">Encryption/Decryption Execution</h6>
                            </div>
                            <div class="card-body">
                                <form @submit.prevent="executeTool" autocomplete="off">
                                    <div class="mb-3">
                                        <label for="algorithm" class="form-label small">Algorithm</label>
                                        <select class="form-select form-select-sm font-monospace" id="algorithm" v-model="form.algorithm" required>
                                            <option v-for="algo in algorithms" :key="algo" :value="algo">{{ algo }}</option>
                                        </select>
                                    </div>
                                    <div class="mb-3">
                                        <label for="password" class="form-label small">Password</label>
                                        <div class="input-group input-group-sm">
                                            <input type="text" class="form-control font-monospace" id="password" v-model="form.password"
                                                   required autocomplete="off"
                                                   :style="{ '-webkit-text-security': showPassword ? 'none' : 'disc' }">
                                            <button class="btn btn-outline-secondary" type="button" @click="showPassword = !showPassword" title="Show/Hide Password">
                                                <i class="bi" :class="showPassword ? 'bi-eye-slash' : 'bi-eye'"></i>
                                            </button>
                                        </div>
                                    </div>
                                    <div class="mb-3">
                                        <label for="salt" class="form-label small">Salt (Optional)</label>
                                        <input type="text" class="form-control form-control-sm font-monospace" id="salt" v-model="form.salt">
                                        <div class="form-text text-muted" style="font-size: 0.75rem;">
                                            AES-based algorithms require at least 16 characters. Legacy algorithms require at least 8 characters.
                                        </div>
                                    </div>
                                    <hr class="my-3">
                                    <div class="mb-3">
                                        <label class="form-label small">Operation Mode</label>
                                        <div class="d-flex gap-3">
                                            <div class="form-check">
                                                <input class="form-check-input" type="radio" id="modeEncrypt" value="encrypt" v-model="form.mode">
                                                <label class="form-check-label small" for="modeEncrypt">Encrypt</label>
                                            </div>
                                            <div class="form-check">
                                                <input class="form-check-input" type="radio" id="modeDecrypt" value="decrypt" v-model="form.mode">
                                                <label class="form-check-label small" for="modeDecrypt">Decrypt</label>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="mb-3">
                                        <label for="text" class="form-label small">Input Text</label>
                                        <textarea class="form-control form-control-sm font-monospace" id="text" v-model="form.text" rows="3" required placeholder="Text to encrypt or decrypt"></textarea>
                                    </div>
                                    <div class="d-grid">
                                        <button type="submit" class="btn btn-primary" :disabled="submitting">
                                            <span v-if="submitting" class="spinner-border spinner-border-sm me-1" role="status"></span>
                                            <i v-else class="bi bi-lightning-fill me-1"></i> Execute
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>

                        <div class="card shadow-sm overflow-hidden mt-3" v-if="hasResult">
                            <div class="card-header bg-success-subtle py-2">
                                <h6 class="mb-0 small fw-bold">Execution Result</h6>
                            </div>
                            <div class="card-body">
                                <div class="input-group">
                                    <textarea class="form-control font-monospace text-primary bg-body-tertiary" :value="resultText" rows="3" readonly></textarea>
                                    <button class="btn btn-outline-secondary" type="button" @click="copyResult" title="Copy Result">
                                        <i v-if="copied" class="bi bi-check-lg text-success"></i>
                                        <i v-else class="bi bi-clipboard"></i>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="col-lg-7">
                        <div class="card shadow-sm overflow-hidden h-100">
                            <div class="card-header bg-body-tertiary d-flex justify-content-between align-items-center">
                                <h6 class="mb-0 small fw-bold">Execution History</h6>
                                <button type="button" class="btn btn-link btn-xs text-danger p-0" @click="clearHistory" :disabled="history.length === 0">
                                    <i class="bi bi-trash me-1"></i> Clear
                                </button>
                            </div>
                            <div class="card-body p-0">
                                <div class="table-responsive">
                                    <table class="table table-hover table-sm text-nowrap mb-0 small">
                                        <thead>
                                        <tr>
                                            <th class="ps-3" style="width: 120px;">Time</th>
                                            <th style="width: 80px;">Mode</th>
                                            <th>Algorithm</th>
                                            <th class="text-end pe-3">Action</th>
                                        </tr>
                                        </thead>
                                        <tbody>
                                        <tr v-for="(item, index) in history" :key="index">
                                            <td class="ps-3 text-muted">{{ item.time }}</td>
                                            <td>
                                                <span class="badge" :class="item.mode === 'encrypt' ? 'bg-primary' : 'bg-info'">
                                                    {{ (item.mode || '').toUpperCase() }}
                                                </span>
                                            </td>
                                            <td class="text-truncate" style="max-width: 200px;" :title="item.algorithm">{{ item.algorithm }}</td>
                                            <td class="text-end pe-3">
                                                <button type="button" class="btn btn-sm btn-outline-secondary py-0" @click="restoreFromHistory(index)" title="Restore">
                                                    <i class="bi bi-arrow-repeat"></i>
                                                </button>
                                            </td>
                                        </tr>
                                        </tbody>
                                    </table>
                                    <div v-if="history.length === 0" class="text-center py-5 text-muted">
                                        <i class="bi bi-clock-history fs-2 d-block mb-2"></i>
                                        No execution history yet.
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

    return {
        unmount() {
            app.unmount();
        }
    };
}
