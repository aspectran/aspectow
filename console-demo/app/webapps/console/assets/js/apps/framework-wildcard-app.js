import { createApp, ref, onMounted } from 'vue';

export const meta = {
    title: 'Wildcard Tester',
    group: 'tools-menu',
    groupLabel: 'Developer Tools',
    style: 'wildcard-page'
};

const HISTORY_KEY = 'wildcard_tester_history';

const QUICK_EXAMPLES = [
    { pattern: '/static/**', input: '/static/js/app.js', separator: '/', sepLabel: '/' },
    { pattern: 'com.example.**.Service*', input: 'com.example.member.MemberService', separator: '.', sepLabel: '.' },
    { pattern: 'abc?', input: 'abcd', separator: '', sepLabel: '-' },
    { pattern: 'abc+', input: 'abcd', separator: '', sepLabel: '-' }
];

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
            const pattern = ref('');
            const input = ref('');
            const separator = ref('/');
            const submitting = ref(false);

            const result = ref(null);
            const history = ref([]);

            function addToHistory(item) {
                const current = history.value;
                if (current.length > 0) {
                    const last = current[0];
                    if (last.pattern === item.pattern && last.input === item.input && last.separator === item.separator) {
                        return;
                    }
                }
                const updated = [item, ...current];
                if (updated.length > 20) {
                    updated.length = 20;
                }
                history.value = updated;
                localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
            }

            async function testMatch() {
                if (!pattern.value || !input.value || submitting.value) return;
                submitting.value = true;
                try {
                    const body = new URLSearchParams({
                        pattern: pattern.value,
                        input: input.value,
                        separator: separator.value
                    });
                    const res = await fetch(`${basePath}/framework/wildcard/test`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
                        },
                        body: body.toString()
                    });
                    const json = await res.json();
                    if (json && json.success && json.data) {
                        result.value = json.data;
                        addToHistory({
                            time: new Date().toLocaleTimeString(),
                            pattern: pattern.value,
                            input: input.value,
                            separator: separator.value,
                            matched: json.data.matched,
                            masked: json.data.masked,
                            weight: json.data.weight
                        });
                    } else {
                        const msg = (json && json.error && json.error.message) ? json.error.message : 'Unknown error';
                        alert('Error: ' + msg);
                    }
                } catch {
                    alert('System error occurred');
                } finally {
                    submitting.value = false;
                }
            }

            function applyExample(ex) {
                pattern.value = ex.pattern;
                input.value = ex.input;
                separator.value = ex.separator;
                testMatch();
            }

            function restoreFromHistory(index) {
                const item = history.value[index];
                if (!item) return;
                pattern.value = item.pattern;
                input.value = item.input;
                separator.value = item.separator;
                result.value = {
                    matched: item.matched,
                    masked: item.masked,
                    weight: item.weight
                };
            }

            function clearHistory() {
                if (confirm('Clear all execution history?')) {
                    localStorage.removeItem(HISTORY_KEY);
                    history.value = [];
                }
            }

            onMounted(() => {
                history.value = loadHistoryFromStorage();
            });

            return {
                examples: QUICK_EXAMPLES,
                pattern,
                input,
                separator,
                submitting,
                result,
                history,
                testMatch,
                applyExample,
                restoreFromHistory,
                clearHistory
            };
        },
        template: `
            <div>
                <div class="d-flex flex-column flex-sm-row justify-content-between align-items-md-start gap-3 mb-3">
                    <h3 class="fw-bold mb-0"><i class="bi bi-stars me-2"></i> Wildcard Tester</h3>
                    <div class="d-flex justify-content-end align-items-center gap-2">
                        <span class="small text-muted d-none d-md-inline">For detailed usage, refer to:</span>
                        <a href="https://aspectran.com/en/docs/guides/aspectran-wildcard-matching/" target="_blank" rel="noopener noreferrer" class="btn btn-outline-info btn-sm">
                            <i class="bi bi-book me-1"></i> Match Guide
                        </a>
                    </div>
                </div>

                <div class="row g-3">
                    <div class="col-lg-5">
                        <div class="card shadow-sm overflow-hidden">
                            <div class="card-header bg-body-tertiary">
                                <h6 class="mb-0 small fw-bold">Test Configuration</h6>
                            </div>
                            <div class="card-body">
                                <form @submit.prevent="testMatch" autocomplete="off">
                                    <div class="mb-3">
                                        <label for="pattern" class="form-label small">Pattern</label>
                                        <input type="text" class="form-control font-monospace" id="pattern" v-model="pattern" placeholder="e.g. /static/**" required>
                                        <div class="form-text small">Use *, **, ?, + tokens.</div>
                                    </div>
                                    <div class="mb-3">
                                        <label for="input" class="form-label small">Input String</label>
                                        <input type="text" class="form-control font-monospace" id="input" v-model="input" placeholder="String to match" required>
                                    </div>
                                    <div class="mb-3">
                                        <label for="separator" class="form-label small">Separator (Optional)</label>
                                        <input type="text" class="form-control form-control-sm font-monospace" id="separator" v-model="separator" maxlength="1" style="width: 60px;">
                                        <div class="form-text small">e.g. <code>/</code> for paths, <code>.</code> for packages.</div>
                                    </div>
                                    <div class="d-grid mt-4">
                                        <button type="submit" class="btn btn-primary" :disabled="submitting">
                                            <span v-if="submitting" class="spinner-border spinner-border-sm me-1" role="status"></span>
                                            <i v-else class="bi bi-play-fill me-1"></i> Test Match
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>

                        <div class="card shadow-sm overflow-hidden mt-3" v-if="result">
                            <div class="card-header bg-body-tertiary py-2">
                                <h6 class="mb-0 small fw-bold">Result Detail</h6>
                            </div>
                            <div class="card-body">
                                <div class="text-center mb-3">
                                    <template v-if="result.matched">
                                        <div class="display-6 text-success"><i class="bi bi-check-circle-fill"></i></div>
                                        <div class="fw-bold text-success mt-2">MATCHED</div>
                                    </template>
                                    <template v-else>
                                        <div class="display-6 text-danger"><i class="bi bi-x-circle-fill"></i></div>
                                        <div class="fw-bold text-danger mt-2">NOT MATCHED</div>
                                    </template>
                                </div>
                                <div class="row g-2">
                                    <div class="col-12">
                                        <label class="small text-muted mb-0">Masked (Extracted Data)</label>
                                        <div class="p-2 bg-body-tertiary border rounded font-monospace small">
                                            {{ result.matched ? (result.masked || '(empty)') : '-' }}
                                        </div>
                                    </div>
                                    <div class="col-12 mt-2">
                                        <label class="small text-muted mb-0">Pattern Weight</label>
                                        <div class="p-2 bg-body-tertiary border rounded font-monospace small">{{ result.weight }}</div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="col-lg-7">
                        <div class="card shadow-sm overflow-hidden">
                            <div class="card-header bg-body-tertiary d-flex justify-content-between align-items-center">
                                <h6 class="mb-0 small fw-bold">Quick Examples</h6>
                            </div>
                            <div class="card-body p-0">
                                <div class="table-responsive">
                                    <table class="table table-hover table-sm text-nowrap mb-0 small">
                                        <thead>
                                        <tr>
                                            <th class="ps-3">Pattern</th>
                                            <th>Input</th>
                                            <th>Sep</th>
                                            <th class="text-end pe-3">Apply</th>
                                        </tr>
                                        </thead>
                                        <tbody>
                                        <tr v-for="(ex, idx) in examples" :key="idx">
                                            <td class="ps-3 font-monospace">{{ ex.pattern }}</td>
                                            <td class="font-monospace">{{ ex.input }}</td>
                                            <td class="text-center">{{ ex.sepLabel }}</td>
                                            <td class="text-end pe-3">
                                                <button type="button" class="btn btn-sm btn-link p-0" @click="applyExample(ex)" title="Apply">
                                                    <i class="bi bi-arrow-left"></i>
                                                </button>
                                            </td>
                                        </tr>
                                        </tbody>
                                    </table>
                                </div>
                                <div class="p-3 border-top bg-body-tertiary">
                                    <div class="d-flex justify-content-between align-items-center mb-2">
                                        <h6 class="small fw-bold mb-0">Token Reference</h6>
                                    </div>
                                    <div class="row g-1 gx-md-2">
                                        <div class="col-md-6">
                                            <div class="d-flex align-items-start gap-2">
                                                <code class="fw-bold text-primary" style="font-size: 1.1rem;">*</code>
                                                <div class="small text-muted">Matches 0 or more characters <strong>within a segment</strong> (cannot cross separators).</div>
                                            </div>
                                        </div>
                                        <div class="col-md-6">
                                            <div class="d-flex align-items-start gap-2">
                                                <code class="fw-bold text-primary" style="font-size: 1.1rem;">**</code>
                                                <div class="small text-muted">Matches 0 or more characters <strong>across multiple segments</strong> (includes separators).</div>
                                            </div>
                                        </div>
                                        <div class="col-md-6">
                                            <div class="d-flex align-items-start gap-2">
                                                <code class="fw-bold text-primary" style="font-size: 1.1rem;">?</code>
                                                <div class="small text-muted">Matches <strong>0 or 1 optional</strong> character within a segment.</div>
                                            </div>
                                        </div>
                                        <div class="col-md-6">
                                            <div class="d-flex align-items-start gap-2">
                                                <code class="fw-bold text-primary" style="font-size: 1.1rem;">+</code>
                                                <div class="small text-muted">Matches <strong>exactly 1</strong> character within a segment (cannot be empty).</div>
                                            </div>
                                        </div>
                                    </div>
                                    <div class="mt-3 pt-2 border-top border-secondary border-opacity-10 text-end">
                                        <a href="https://aspectran.com/en/docs/guides/aspectran-wildcard-matching/" target="_blank" rel="noopener noreferrer" class="small text-info text-decoration-none">
                                            Learn more in the official guide <i class="bi bi-arrow-right-short"></i>
                                        </a>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div class="card shadow-sm overflow-hidden mt-3">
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
                                            <th style="width: 80px;">Result</th>
                                            <th>Pattern / Input</th>
                                            <th class="text-end pe-3">Action</th>
                                        </tr>
                                        </thead>
                                        <tbody>
                                        <tr v-for="(item, index) in history" :key="index">
                                            <td class="align-middle ps-3 text-muted">{{ item.time }}</td>
                                            <td class="align-middle">
                                                <span class="badge" :class="item.matched ? 'bg-success' : 'bg-danger'">
                                                    {{ item.matched ? 'MATCHED' : 'NO MATCH' }}
                                                </span>
                                            </td>
                                            <td class="align-middle text-truncate" style="max-width: 300px;">
                                                <div class="fw-bold">{{ item.pattern }}</div>
                                                <div class="text-muted" style="font-size: 0.75rem;">{{ item.input }}</div>
                                            </td>
                                            <td class="align-middle text-end pe-3">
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
