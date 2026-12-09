import { createApp, ref, onMounted } from 'vue';

export const meta = {
    title: 'AsEL Tester',
    group: 'tools-menu',
    groupLabel: 'Developer Tools',
    style: 'asel-page'
};

const HISTORY_KEY = 'asel_tester_history';

const QUICK_EXAMPLES = [
    { badge: 'bg-secondary', label: 'String', expr: "${id} + '(' + ${status} + ')'" },
    { badge: 'bg-danger', label: 'Prop', expr: '%{asel.test.app.name}' },
    { badge: 'bg-info', label: 'Attr', expr: "@{sampleUser^nickname} ?: 'Guest'" },
    { badge: 'bg-success', label: 'Map', expr: "#{aselTestBean^metadata}['version']" },
    { badge: 'bg-warning text-dark', label: 'Method', expr: '#{aselTestBean}.isAvailable()' },
    { badge: 'bg-primary', label: 'Bean', expr: '#{aselTestBean^name}' }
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

function formatValue(value) {
    if (typeof value === 'object' && value !== null) {
        return JSON.stringify(value, null, 2);
    }
    return value === null ? 'null' : String(value);
}

export function mount(container, routeContext = {}) {
    const basePath = routeContext.basePath || '';

    const app = createApp({
        setup() {
            const expression = ref('');
            const submitting = ref(false);

            const hasResult = ref(false);
            const isError = ref(false);
            const resultType = ref('');
            const resultText = ref('');

            const history = ref([]);

            function showResult(value, type) {
                hasResult.value = true;
                isError.value = false;
                resultType.value = type || 'unknown';
                resultText.value = formatValue(value);
            }

            function showError(msg) {
                hasResult.value = true;
                isError.value = true;
                resultType.value = 'Error';
                resultText.value = msg;
            }

            function addToHistory(item) {
                const current = history.value;
                if (current.length > 0 && current[0].expression === item.expression) {
                    return;
                }
                const updated = [item, ...current];
                if (updated.length > 20) {
                    updated.length = 20;
                }
                history.value = updated;
                localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
            }

            async function evaluateExpression() {
                if (!expression.value || submitting.value) return;
                submitting.value = true;
                try {
                    const body = new URLSearchParams({
                        expression: expression.value
                    });
                    const res = await fetch(`${basePath}/framework/asel/test`, {
                        method: 'POST',
                        headers: {
                            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8'
                        },
                        body: body.toString()
                    });
                    const json = await res.json();
                    if (json && json.success && json.data) {
                        showResult(json.data.result, json.data.type);
                        addToHistory({
                            time: new Date().toLocaleTimeString(),
                            expression: expression.value,
                            result: json.data.result,
                            type: json.data.type
                        });
                    } else {
                        const msg = (json && json.error && json.error.message) ? json.error.message : 'Evaluation failed';
                        showError(msg);
                    }
                } catch {
                    alert('System error occurred');
                } finally {
                    submitting.value = false;
                }
            }

            function applyExample(expr) {
                expression.value = expr;
                evaluateExpression();
            }

            function restoreFromHistory(index) {
                const item = history.value[index];
                if (!item) return;
                expression.value = item.expression;
                showResult(item.result, item.type);
            }

            function clearHistory() {
                if (confirm('Clear all history?')) {
                    localStorage.removeItem(HISTORY_KEY);
                    history.value = [];
                }
            }

            onMounted(() => {
                history.value = loadHistoryFromStorage();
            });

            return {
                examples: QUICK_EXAMPLES,
                expression,
                submitting,
                hasResult,
                isError,
                resultType,
                resultText,
                history,
                evaluateExpression,
                applyExample,
                restoreFromHistory,
                clearHistory
            };
        },
        template: `
            <div>
                <div class="d-flex flex-column flex-sm-row justify-content-between gap-3 mb-3">
                    <h3 class="fw-bold mb-0"><i class="bi bi-braces-asterisk me-2"></i> AsEL Tester</h3>
                    <div class="d-flex justify-content-end align-items-center gap-2">
                        <span class="small text-muted d-none d-md-inline">For detailed usage, refer to:</span>
                        <a href="https://aspectran.com/en/docs/guides/introduce-asel/" target="_blank" rel="noopener noreferrer" class="btn btn-outline-info btn-sm">
                            <i class="bi bi-book me-1"></i> AsEL Guide
                        </a>
                    </div>
                </div>

                <div class="row g-3">
                    <div class="col-lg-6">
                        <div class="card shadow-sm overflow-hidden">
                            <div class="card-header bg-body-tertiary">
                                <h6 class="mb-0 small fw-bold">Expression Evaluation</h6>
                            </div>
                            <div class="card-body">
                                <form @submit.prevent="evaluateExpression" autocomplete="off">
                                    <div class="mb-3">
                                        <label for="expression" class="form-label small">Expression</label>
                                        <textarea class="form-control font-monospace" id="expression" v-model="expression" rows="3"
                                                  placeholder="e.g. #{aselTestBean^metadata}['version']" required></textarea>
                                        <div class="form-text small">
                                            <i class="bi bi-info-circle me-1"></i>
                                            Tokens (<code>#{}</code>, <code>@{}</code>) find objects; use OGNL (<code>.</code>, <code>[]</code>, <code>?:</code>, <code>+</code>) <strong>outside</strong> the braces.
                                        </div>
                                    </div>
                                    <div class="d-grid mt-4">
                                        <button type="submit" class="btn btn-primary" :disabled="submitting">
                                            <span v-if="submitting" class="spinner-border spinner-border-sm me-1" role="status"></span>
                                            <i v-else class="bi bi-play-fill me-1"></i> Evaluate Expression
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>

                        <div class="card shadow-sm overflow-hidden mt-3" v-if="hasResult">
                            <div class="card-header bg-body-tertiary d-flex justify-content-between align-items-center py-2">
                                <h6 class="mb-0 small fw-bold">Evaluation Result</h6>
                                <span class="badge font-monospace" :class="isError ? 'bg-danger' : 'bg-secondary'" style="font-size: 0.7rem;">{{ resultType }}</span>
                            </div>
                            <div class="card-body">
                                <div class="p-3 bg-body-tertiary border rounded">
                                    <pre class="mb-0 font-monospace" :class="isError ? 'text-danger' : 'text-primary'" style="white-space: pre-wrap; word-break: break-all;">{{ resultText }}</pre>
                                </div>
                            </div>
                        </div>
                    </div>

                    <div class="col-lg-6">
                        <div class="card shadow-sm overflow-hidden mt-3 mt-lg-0">
                            <div class="card-header bg-body-tertiary">
                                <h6 class="mb-0 small fw-bold">Quick Examples</h6>
                            </div>
                            <div class="card-body p-0">
                                <div class="table-responsive">
                                    <table class="table table-hover table-sm text-nowrap mb-0 small">
                                        <thead>
                                        <tr>
                                            <th class="ps-3">Type</th>
                                            <th>Expression</th>
                                            <th class="text-end pe-3">Apply</th>
                                        </tr>
                                        </thead>
                                        <tbody>
                                        <tr v-for="(ex, idx) in examples" :key="idx">
                                            <td class="ps-3"><span class="badge" :class="ex.badge">{{ ex.label }}</span></td>
                                            <td class="font-monospace">{{ ex.expr }}</td>
                                            <td class="text-end pe-3">
                                                <button type="button" class="btn btn-sm btn-link p-0" @click="applyExample(ex.expr)" title="Apply">
                                                    <i class="bi bi-arrow-left"></i>
                                                </button>
                                            </td>
                                        </tr>
                                        </tbody>
                                    </table>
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
                                <div class="table-responsive" style="max-height: 250px;">
                                    <table class="table table-hover table-sm text-nowrap mb-0 small">
                                        <thead class="sticky-top">
                                        <tr>
                                            <th class="ps-3" style="width: 100px;">Time</th>
                                            <th>Expression</th>
                                            <th class="text-end pe-3">Action</th>
                                        </tr>
                                        </thead>
                                        <tbody>
                                        <tr v-for="(item, index) in history" :key="index">
                                            <td class="ps-3 text-muted">{{ item.time }}</td>
                                            <td class="text-truncate font-monospace" style="max-width: 250px;" :title="item.expression">{{ item.expression }}</td>
                                            <td class="text-end pe-3">
                                                <button type="button" class="btn btn-sm btn-outline-secondary py-0" @click="restoreFromHistory(index)" title="Restore">
                                                    <i class="bi bi-arrow-repeat"></i>
                                                </button>
                                            </td>
                                        </tr>
                                        </tbody>
                                    </table>
                                    <div v-if="history.length === 0" class="text-center py-4 text-muted">
                                        <i class="bi bi-clock-history fs-3 d-block mb-2"></i>
                                        No history yet.
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <div class="row mt-4">
                    <div class="col-12">
                        <div class="card shadow-sm overflow-hidden">
                            <div class="card-header bg-body-secondary py-2 d-flex justify-content-between align-items-center">
                                <h6 class="mb-0 small fw-bold"><i class="bi bi-info-square me-2"></i> Sandbox Context Information</h6>
                                <span class="badge bg-primary" style="font-size: 0.65rem;">AVAILABLE DATA</span>
                            </div>
                            <div class="card-body bg-body-tertiary">
                                <div class="row g-3">
                                    <div class="col-lg-6">
                                        <label class="small text-muted fw-bold mb-2 text-uppercase" style="font-size: 0.7rem; letter-spacing: 0.5px;">Bean: <code>#{aselTestBean}</code> (Java Source)</label>
                                        <div class="p-3 border rounded bg-body" style="max-height: 520px; overflow-y: auto;">
<pre class="mb-0 font-monospace java-code" style="font-size: 0.8rem; line-height: 1.5;"><span class="hl-annotation">@Component</span>
<span class="hl-annotation">@Bean</span>(<span class="hl-string">"aselTestBean"</span>)
<span class="hl-keyword">public class</span> <span class="hl-class">AselTestBean</span> {

    <span class="hl-keyword">public</span> <span class="hl-type">String</span> <span class="hl-method">getName</span>() {
        <span class="hl-keyword">return</span> <span class="hl-string">"AsEL Expression Tester"</span>;
    }

    <span class="hl-keyword">public</span> <span class="hl-type">int</span> <span class="hl-method">getValue</span>() {
        <span class="hl-keyword">return</span> <span class="hl-number">12345</span>;
    }

    <span class="hl-keyword">public</span> <span class="hl-type">boolean</span> <span class="hl-method">isAvailable</span>() {
        <span class="hl-keyword">return</span> <span class="hl-keyword">true</span>;
    }

    <span class="hl-keyword">public</span> <span class="hl-type">LocalDateTime</span> <span class="hl-method">getServerTime</span>() {
        <span class="hl-keyword">return</span> <span class="hl-class">LocalDateTime</span>.now();
    }

    <span class="hl-keyword">public</span> <span class="hl-type">List</span>&lt;<span class="hl-type">String</span>&gt; <span class="hl-method">getTags</span>() {
        <span class="hl-keyword">return</span> <span class="hl-class">List</span>.of(<span class="hl-string">"aspectran"</span>, <span class="hl-string">"asel"</span>, <span class="hl-string">"expression"</span>);
    }

    <span class="hl-keyword">public</span> <span class="hl-type">Map</span>&lt;<span class="hl-type">String</span>, <span class="hl-type">Object</span>&gt; <span class="hl-method">getMetadata</span>() {
        <span class="hl-keyword">return</span> <span class="hl-class">Map</span>.of(<span class="hl-string">"version"</span>, <span class="hl-string">"1.0.0"</span>, <span class="hl-string">"environment"</span>, <span class="hl-string">"console"</span>);
    }

    <span class="hl-keyword">public</span> <span class="hl-type">String</span> <span class="hl-method">greet</span>(<span class="hl-type">String</span> user) {
        <span class="hl-keyword">return</span> <span class="hl-string">"Hello, "</span> + user + <span class="hl-string">"! Welcome to AsEL."</span>;
    }
}</pre>
                                        </div>
                                    </div>
                                    <div class="col-lg-6 border-start-lg">
                                        <div class="mb-2">
                                            <label class="small text-muted fw-bold mb-2 text-uppercase" style="font-size: 0.7rem; letter-spacing: 0.5px;">Attributes: <code>@{}</code></label>
                                            <div class="table-responsive">
                                                <table class="table table-sm table-bordered small mb-0">
                                                    <thead class="table-group-divider">
                                                        <tr><th style="width: 35%;">Token</th><th>Description</th></tr>
                                                    </thead>
                                                    <tbody>
                                                        <tr><td><code>@{sampleAttr}</code></td><td>Sample string data</td></tr>
                                                        <tr><td><code>@{sampleRole}</code></td><td>Sample role (ADMIN)</td></tr>
                                                        <tr><td><code>@{sampleUser}</code></td><td>Sample user (Map object)</td></tr>
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>
                                        <div class="mb-2">
                                            <label class="small text-muted fw-bold mb-2 text-uppercase" style="font-size: 0.7rem; letter-spacing: 0.5px;">Parameters: <code>\${}</code></label>
                                            <div class="table-responsive">
                                                <table class="table table-sm table-bordered small mb-0">
                                                    <thead class="table-group-divider">
                                                        <tr><th style="width: 35%;">Token</th><th>Description</th></tr>
                                                    </thead>
                                                    <tbody>
                                                        <tr><td><code>\${id}</code></td><td>Sample user ID ("tester")</td></tr>
                                                        <tr><td><code>\${status}</code></td><td>Sample status ("active")</td></tr>
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>
                                        <div class="mb-2">
                                            <label class="small text-muted fw-bold mb-2 text-uppercase" style="font-size: 0.7rem; letter-spacing: 0.5px;">Properties: <code>%{}</code></label>
                                            <div class="table-responsive">
                                                <table class="table table-sm table-bordered small mb-0">
                                                    <thead class="table-group-divider">
                                                        <tr><th style="width: 35%;">Token</th><th>Description</th></tr>
                                                    </thead>
                                                    <tbody>
                                                        <tr><td><code>%{asel.test.app.name}</code></td><td>Sample application name</td></tr>
                                                        <tr><td><code>%{asel.test.app.version}</code></td><td>Sample version info</td></tr>
                                                    </tbody>
                                                </table>
                                            </div>
                                            <div class="form-text mt-1 text-danger" style="font-size: 0.7rem;">
                                                <i class="bi bi-shield-lock-fill me-1"></i>
                                                System properties (<code>system:</code>, <code>classpath:</code>) are restricted for security.
                                            </div>
                                        </div>
                                        <div class="alert alert-info py-2 mb-0 border-0 shadow-none" style="font-size: 0.75rem;">
                                            <h6 class="alert-heading fw-bold mb-1" style="font-size: 0.8rem;"><i class="bi bi-lightbulb me-1"></i> Sandbox Tips</h6>
                                            <ul class="ps-3 mb-0">
                                                <li>Try <code>\${id} + ' (' + \${status} + ')'</code></li>
                                                <li>Try <code>@{sampleUser^nickname} ?: 'Guest'</code></li>
                                                <li>Try <code>#{aselTestBean^metadata}['version']</code></li>
                                                <li>Try <code>#{aselTestBean}.isAvailable()</code></li>
                                            </ul>
                                        </div>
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
