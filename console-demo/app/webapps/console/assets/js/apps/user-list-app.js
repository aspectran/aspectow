import { createApp, ref, reactive, onMounted, onUnmounted } from 'vue';
import { PaginationNav } from '@console/components/PaginationNav.js';
import { readSsrInitialState, getCookie, setCookie, calcAutoPageSize, formatTime } from '@console/utils/console-utils.js';

export const meta = {
    title: 'Users',
    group: 'accounts-menu',
    groupLabel: 'Accounts',
    style: 'user-management-page'
};

export function mount(container, routeContext = {}) {
    const basePath = routeContext.basePath || '';

    const app = createApp({
        components: {
            PaginationNav
        },
        setup() {
            const loading = ref(true);
            const loadError = ref('');

            const userList = ref([]);
            const roleList = ref([]);
            const permissionList = ref([]);
            const pageInfo = ref({ number: 1, size: 10, totalElements: 0, totalPages: 0 });
            const searchKeyword = ref('');
            const pageSizeMode = ref('auto');

            const canManageUsers = ref(false);
            const isDemo = ref(false);

            // Role Modal
            const roleModalEl = ref(null);
            let roleModal = null;
            const selectedRoleId = ref('');
            const selectedPermIds = ref([]);
            const savingRole = ref(false);

            // User Modal
            const userModalEl = ref(null);
            let userModal = null;
            const showPassword = ref(false);
            const savingUser = ref(false);
            const userForm = reactive({
                userId: '',
                failedAttempts: 0,
                username: '',
                password: '',
                nickname: '',
                email: '',
                status: 'NORMAL',
                allowedIps: '',
                ipBindingMode: 'STRICT',
                roleIds: []
            });

            function applyState(data) {
                userList.value = Array.isArray(data.userList) ? data.userList : [];
                roleList.value = Array.isArray(data.roleList) ? data.roleList : [];
                permissionList.value = Array.isArray(data.permissionList) ? data.permissionList : [];
                pageInfo.value = data.pageInfo || { number: 1, size: 10, totalElements: 0, totalPages: 0 };
                searchKeyword.value = data.searchKeyword || '';
                canManageUsers.value = Boolean(data.permissions && data.permissions.canManageUsers);
                isDemo.value = Boolean(data.permissions && data.permissions.isDemo);
            }

            async function loadInitialData() {
                loading.value = true;
                loadError.value = '';
                try {
                    const ssrState = readSsrInitialState();
                    if (ssrState && ssrState.permissions) {
                        applyState(ssrState);
                    } else {
                        const res = await fetch(`${basePath}/user/init${window.location.search}`);
                        const json = await res.json();
                        if (json && json.success && json.data) {
                            applyState(json.data);
                        } else {
                            loadError.value = (json && json.error && json.error.message)
                                ? json.error.message : 'Failed to load users.';
                        }
                    }
                    syncPageSizePreference();
                } catch (err) {
                    console.error('Failed to load users:', err);
                    loadError.value = 'Error occurred while loading users.';
                } finally {
                    loading.value = false;
                }
            }

            function syncPageSizePreference() {
                const mode = getCookie('user_list_page_size_mode');
                const savedSize = getCookie('user_list_page_size');
                if (mode === 'auto' || !savedSize) {
                    pageSizeMode.value = 'auto';
                    const autoSize = calcAutoPageSize(49);
                    setCookie('user_list_page_size', String(autoSize));
                    setCookie('user_list_page_size_mode', 'auto');
                } else {
                    pageSizeMode.value = savedSize;
                }
            }

            async function fetchPage(pageNum = 1) {
                try {
                    const params = new URLSearchParams();
                    const q = searchKeyword.value.trim();
                    if (q) params.set('searchKeyword', q);
                    params.set('page', String(pageNum));

                    const res = await fetch(`${basePath}/user/init?${params.toString()}`);
                    const json = await res.json();
                    if (json && json.success && json.data) {
                        applyState(json.data);
                        const urlParams = new URLSearchParams();
                        if (q) urlParams.set('searchKeyword', q);
                        if (pageNum > 1) urlParams.set('page', String(pageNum));
                        const qs = urlParams.toString();
                        window.history.replaceState({}, '', `${window.location.pathname}${qs ? '?' + qs : ''}`);
                    } else {
                        alert('Failed to load users: ' + (json?.error?.message || 'Unknown error'));
                    }
                } catch {
                    alert('System error occurred while loading users.');
                }
            }

            function performSearch() {
                fetchPage(1);
            }

            function clearSearch() {
                searchKeyword.value = '';
                fetchPage(1);
            }

            function onPageSizeChange() {
                if (pageSizeMode.value === 'auto') {
                    const autoSize = calcAutoPageSize(49);
                    setCookie('user_list_page_size', String(autoSize));
                    setCookie('user_list_page_size_mode', 'auto');
                } else {
                    setCookie('user_list_page_size', String(pageSizeMode.value));
                    setCookie('user_list_page_size_mode', 'manual');
                }
                fetchPage(1);
            }

            function ensureUserModal() {
                if (!userModal && userModalEl.value && window.bootstrap) {
                    userModal = new window.bootstrap.Modal(userModalEl.value);
                }
                return userModal;
            }

            function ensureRoleModal() {
                if (!roleModal && roleModalEl.value && window.bootstrap) {
                    roleModal = new window.bootstrap.Modal(roleModalEl.value);
                }
                return roleModal;
            }

            function openUserModal(user = null) {
                showPassword.value = false;
                if (user) {
                    userForm.userId = user.userId || '';
                    userForm.failedAttempts = user.failedAttempts || 0;
                    userForm.username = user.username || '';
                    userForm.password = '';
                    userForm.nickname = user.nickname || '';
                    userForm.email = user.email || '';
                    userForm.status = user.status || 'NORMAL';
                    userForm.allowedIps = user.allowedIps || '';
                    userForm.ipBindingMode = user.ipBindingMode || 'STRICT';
                    userForm.roleIds = Array.isArray(user.roles) ? user.roles.map(r => r.roleId) : [];
                } else {
                    userForm.userId = '';
                    userForm.failedAttempts = 0;
                    userForm.username = '';
                    userForm.password = '';
                    userForm.nickname = '';
                    userForm.email = '';
                    userForm.status = 'NORMAL';
                    userForm.allowedIps = '';
                    userForm.ipBindingMode = 'STRICT';
                    userForm.roleIds = [];
                }
                const modal = ensureUserModal();
                if (modal) modal.show();
            }

            async function saveUser() {
                if (savingUser.value) return;
                if (isDemo.value) {
                    alert('Modifying users is not allowed in the demo environment.');
                    if (userModal) userModal.hide();
                    return;
                }
                savingUser.value = true;
                try {
                    const body = new URLSearchParams();
                    if (userForm.userId) body.append('userId', String(userForm.userId));
                    body.append('failedAttempts', String(userForm.failedAttempts || 0));
                    body.append('username', userForm.username);
                    if (userForm.password) body.append('password', userForm.password);
                    body.append('nickname', userForm.nickname);
                    body.append('email', userForm.email);
                    body.append('status', userForm.status);
                    body.append('allowedIps', userForm.allowedIps);
                    body.append('ipBindingMode', userForm.ipBindingMode);
                    for (const roleId of userForm.roleIds) {
                        body.append('roleIds', String(roleId));
                    }

                    const res = await fetch(`${basePath}/user/save`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                        body: body.toString()
                    });
                    const json = await res.json();
                    if (json && json.success) {
                        if (userModal) userModal.hide();
                        await fetchPage(pageInfo.value.number || 1);
                    } else {
                        alert('Error saving user: ' + (json?.error?.message || 'Unknown error'));
                    }
                } catch {
                    alert('System error occurred while saving user');
                } finally {
                    savingUser.value = false;
                }
            }

            async function deleteUser(id) {
                if (isDemo.value) {
                    alert('Deleting users is not allowed in the demo environment.');
                    return;
                }
                if (!confirm('Are you sure you want to delete this user?')) return;
                try {
                    const body = new URLSearchParams({ userId: String(id) });
                    const res = await fetch(`${basePath}/user/delete`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                        body: body.toString()
                    });
                    const json = await res.json();
                    if (json && json.success) {
                        await fetchPage(pageInfo.value.number || 1);
                    } else {
                        alert('Error deleting user: ' + (json?.error?.message || 'Unknown error'));
                    }
                } catch {
                    alert('System error occurred while deleting user');
                }
            }

            function openRoleModal() {
                selectedRoleId.value = '';
                selectedPermIds.value = [];
                const modal = ensureRoleModal();
                if (modal) modal.show();
            }

            function onRoleChange() {
                selectedPermIds.value = [];
                if (!selectedRoleId.value) return;
                const role = roleList.value.find(r => String(r.roleId) === String(selectedRoleId.value));
                if (role && Array.isArray(role.permissions)) {
                    selectedPermIds.value = role.permissions.map(p => p.permId);
                }
            }

            async function saveRolePermissions() {
                if (savingRole.value || !selectedRoleId.value) return;
                if (isDemo.value) {
                    alert('Modifying role permissions is not allowed in the demo environment.');
                    if (roleModal) roleModal.hide();
                    return;
                }
                savingRole.value = true;
                try {
                    const body = new URLSearchParams();
                    body.append('roleId', String(selectedRoleId.value));
                    for (const permId of selectedPermIds.value) {
                        body.append('permIds', String(permId));
                    }
                    const res = await fetch(`${basePath}/user/role/save-permissions`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
                        body: body.toString()
                    });
                    const json = await res.json();
                    if (json && json.success) {
                        if (roleModal) roleModal.hide();
                        await fetchPage(pageInfo.value.number || 1);
                    } else {
                        alert('Error saving permissions: ' + (json?.error?.message || 'Unknown error'));
                    }
                } catch {
                    alert('System error occurred while saving permissions');
                } finally {
                    savingRole.value = false;
                }
            }

            function statusBadgeClass(status) {
                if (status === 'NORMAL') return 'bg-success';
                if (status === 'LOCKED') return 'bg-danger';
                return 'bg-warning';
            }

            onMounted(() => {
                loadInitialData();
            });

            onUnmounted(() => {
                if (userModal && typeof userModal.dispose === 'function') {
                    userModal.dispose();
                    userModal = null;
                }
                if (roleModal && typeof roleModal.dispose === 'function') {
                    roleModal.dispose();
                    roleModal = null;
                }
            });

            return {
                loading,
                loadError,
                userList,
                roleList,
                permissionList,
                pageInfo,
                searchKeyword,
                pageSizeMode,
                canManageUsers,
                roleModalEl,
                selectedRoleId,
                selectedPermIds,
                savingRole,
                userModalEl,
                showPassword,
                savingUser,
                userForm,
                fetchPage,
                performSearch,
                clearSearch,
                onPageSizeChange,
                openUserModal,
                saveUser,
                deleteUser,
                openRoleModal,
                onRoleChange,
                saveRolePermissions,
                statusBadgeClass,
                formatTime
            };
        },
        template: `
            <div v-if="loading" class="d-flex justify-content-center align-items-center p-5 text-muted">
                <div class="spinner-border spinner-border-sm me-2" role="status"></div> Loading Users...
            </div>
            <div v-else-if="loadError" class="alert alert-danger m-3">
                <i class="bi bi-exclamation-triangle me-2"></i>{{ loadError }}
            </div>
            <div v-else>
                <div class="d-flex flex-column flex-md-row justify-content-between align-items-md-start gap-3 mb-3">
                    <div>
                        <h3 class="fw-bold mb-0 text-nowrap"><i class="bi bi-people me-2"></i> User Management</h3>
                    </div>
                    <div class="d-flex flex-wrap justify-content-end align-items-center gap-2">
                        <div class="d-flex flex-wrap justify-content-end align-items-center gap-2">
                            <span class="badge bg-secondary-subtle text-secondary border border-secondary-subtle fw-semibold text-nowrap me-2" id="total-user-count">
                                {{ (pageInfo ? pageInfo.totalElements : userList.length) + ' Users' }}
                            </span>
                            <div class="input-group input-group-sm" style="width: 180px;">
                                <span class="input-group-text cursor-pointer" @click="performSearch"><i class="bi bi-search"></i></span>
                                <input type="text" v-model="searchKeyword" @keydown.enter.prevent="performSearch" class="form-control" placeholder="Search...">
                                <button v-if="searchKeyword" class="btn btn-outline-secondary" type="button" @click="clearSearch" title="Clear search">
                                    <i class="bi bi-x"></i>
                                </button>
                            </div>
                            <select class="form-select form-select-sm w-auto" v-model="pageSizeMode" @change="onPageSizeChange">
                                <option value="auto">Auto</option>
                                <option value="10">10 / page</option>
                                <option value="20">20 / page</option>
                                <option value="30">30 / page</option>
                                <option value="50">50 / page</option>
                                <option value="100">100 / page</option>
                            </select>
                        </div>
                        <div class="d-flex flex-wrap flex-sm-nowrap justify-content-end align-items-center gap-2" v-if="canManageUsers">
                            <button type="button" class="btn btn-sm btn-outline-secondary text-nowrap" @click="openRoleModal">
                                <i class="bi bi-shield-lock"></i> Role Permissions
                            </button>
                            <button type="button" class="btn btn-sm btn-primary text-nowrap" @click="openUserModal(null)">
                                <i class="bi bi-person-plus"></i> New User
                            </button>
                        </div>
                    </div>
                </div>

                <div class="card shadow-sm overflow-hidden">
                    <div class="card-body p-0">
                        <div class="table-responsive">
                            <table class="table table-hover table-striped text-nowrap align-middle mb-0">
                                <thead>
                                <tr>
                                    <th class="ps-3 text-muted small text-uppercase" style="width: 60px;">ID</th>
                                    <th class="text-muted small text-uppercase">Username</th>
                                    <th class="text-muted small text-uppercase">Nickname</th>
                                    <th class="text-muted small text-uppercase">Email</th>
                                    <th class="text-muted small text-uppercase">Roles</th>
                                    <th class="text-muted small text-uppercase">Status</th>
                                    <th class="text-muted small text-uppercase">Created</th>
                                    <th class="text-muted small text-uppercase">Last Login</th>
                                    <th v-if="canManageUsers" class="text-end pe-3 text-muted small text-uppercase">Actions</th>
                                </tr>
                                </thead>
                                <tbody>
                                <tr v-for="user in userList" :key="user.userId">
                                    <td class="ps-3">{{ user.userId }}</td>
                                    <td class="fw-bold">{{ user.username }}</td>
                                    <td>{{ user.nickname }}</td>
                                    <td>{{ user.email }}</td>
                                    <td>
                                        <span v-for="role in (user.roles || [])" :key="role.roleId" class="badge bg-secondary me-1">
                                            {{ role.roleName }}
                                        </span>
                                    </td>
                                    <td>
                                        <span class="badge" :class="statusBadgeClass(user.status)">{{ user.status }}</span>
                                        <span v-if="user.failedAttempts > 0 && user.status === 'NORMAL'"
                                              class="badge bg-warning-subtle text-warning-emphasis border border-warning-subtle ms-1"
                                              :title="'Failed login attempts: ' + user.failedAttempts">
                                            {{ user.failedAttempts }} failed
                                        </span>
                                    </td>
                                    <td class="small text-muted">{{ formatTime(user.createdAt, 'smart') }}</td>
                                    <td class="small text-muted">{{ formatTime(user.lastLoginAt, true) }}</td>
                                    <td v-if="canManageUsers" class="text-end pe-3">
                                        <button type="button" class="btn btn-sm btn-outline-secondary me-1" @click="openUserModal(user)">
                                            <i class="bi bi-pencil"></i>
                                        </button>
                                        <button type="button" class="btn btn-sm btn-outline-danger" @click="deleteUser(user.userId)" :disabled="user.username === 'admin'">
                                            <i class="bi bi-trash"></i>
                                        </button>
                                    </td>
                                </tr>
                                <tr v-if="userList.length === 0">
                                    <td :colspan="canManageUsers ? 9 : 8" class="text-center py-4 text-muted">No users found.</td>
                                </tr>
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>

                <!-- Pagination -->
                <PaginationNav :page-info="pageInfo" @page-change="fetchPage" />

                <!-- Role Modal -->
                <div class="modal fade" ref="roleModalEl" id="roleModal" tabindex="-1" aria-labelledby="roleModalLabel" aria-hidden="true">
                    <div class="modal-dialog">
                        <div class="modal-content">
                            <form @submit.prevent="saveRolePermissions">
                                <div class="modal-header">
                                    <h5 class="modal-title" id="roleModalLabel">Role Permissions</h5>
                                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                                </div>
                                <div class="modal-body">
                                    <div class="mb-3">
                                        <label for="roleSelect" class="form-label">Select Role</label>
                                        <select class="form-select" id="roleSelect" v-model="selectedRoleId" @change="onRoleChange">
                                            <option value="">-- Choose a Role --</option>
                                            <option v-for="role in roleList" :key="role.roleId" :value="role.roleId">{{ role.roleName }}</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label class="form-label">Permissions</label>
                                        <div class="border rounded p-3 bg-body-tertiary">
                                            <div class="form-check mb-2" v-for="perm in permissionList" :key="perm.permId">
                                                <input class="form-check-input" type="checkbox" :value="perm.permId" v-model="selectedPermIds" :id="'perm_' + perm.permId">
                                                <label class="form-check-label" :for="'perm_' + perm.permId">
                                                    <strong>{{ perm.permCode }}</strong>
                                                    <span class="text-muted d-block small">{{ perm.description }}</span>
                                                </label>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                                <div class="modal-footer">
                                    <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
                                    <button type="submit" class="btn btn-primary" :disabled="!selectedRoleId || savingRole">Save Changes</button>
                                </div>
                            </form>
                        </div>
                    </div>
                </div>

                <!-- User Modal -->
                <div class="modal fade" ref="userModalEl" id="userModal" tabindex="-1" aria-labelledby="userModalLabel" aria-hidden="true">
                    <div class="modal-dialog">
                        <div class="modal-content">
                            <form @submit.prevent="saveUser">
                                <div class="modal-header">
                                    <h5 class="modal-title" id="userModalLabel">{{ userForm.userId ? 'Edit User' : 'New User' }}</h5>
                                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
                                </div>
                                <div class="modal-body">
                                    <div class="mb-3">
                                        <label for="username" class="form-label">Username</label>
                                        <input type="text" class="form-control" id="username" v-model="userForm.username" :readonly="Boolean(userForm.userId)" required>
                                    </div>
                                    <div class="mb-3">
                                        <label for="password" class="form-label">Password</label>
                                        <div class="input-group">
                                            <input :type="showPassword ? 'text' : 'password'" class="form-control" id="password" v-model="userForm.password"
                                                   placeholder="Leave blank to keep existing password" :required="!userForm.userId">
                                            <button class="btn btn-outline-secondary" type="button" @click="showPassword = !showPassword" title="Toggle password visibility">
                                                <i class="bi" :class="showPassword ? 'bi-eye-slash' : 'bi-eye'"></i>
                                            </button>
                                        </div>
                                    </div>
                                    <div class="mb-3">
                                        <label for="nickname" class="form-label">Nickname</label>
                                        <input type="text" class="form-control" id="nickname" v-model="userForm.nickname">
                                    </div>
                                    <div class="mb-3">
                                        <label for="email" class="form-label">Email</label>
                                        <input type="email" class="form-control" id="email" v-model="userForm.email">
                                    </div>
                                    <div class="mb-3">
                                        <label for="status" class="form-label">Status</label>
                                        <select class="form-select" id="status" v-model="userForm.status">
                                            <option value="NORMAL">NORMAL</option>
                                            <option value="LOCKED">LOCKED</option>
                                            <option value="EXPIRED">EXPIRED</option>
                                        </select>
                                        <div class="form-text text-warning-emphasis" v-if="userForm.failedAttempts > 0">
                                            <i class="bi bi-exclamation-triangle me-1"></i>{{ userForm.failedAttempts }} failed login attempt(s). Setting status to NORMAL will reset the count.
                                        </div>
                                    </div>
                                    <div class="mb-3">
                                        <label for="allowedIps" class="form-label">Allowed IPs</label>
                                        <input type="text" class="form-control" id="allowedIps" v-model="userForm.allowedIps" placeholder="e.g. 192.168.1.*, 10.0.0.100 (leave blank for any IP)">
                                        <div class="form-text">Comma or space-separated list of allowed IP patterns.</div>
                                    </div>
                                    <div class="mb-3">
                                        <label for="ipBindingMode" class="form-label">Session IP Binding</label>
                                        <select class="form-select" id="ipBindingMode" v-model="userForm.ipBindingMode">
                                            <option value="STRICT">Strict (Exact IP Match)</option>
                                            <option value="RELAXED">Relaxed (User-Agent &amp; Country Match)</option>
                                            <option value="NONE">None (Disabled)</option>
                                        </select>
                                        <div class="form-text">Controls whether a session is invalidated when the client IP address changes.</div>
                                    </div>
                                    <div>
                                        <label class="form-label">Roles</label>
                                        <div>
                                            <div class="form-check form-check-inline mb-1" v-for="role in roleList" :key="role.roleId">
                                                <input class="form-check-input" type="checkbox" :value="role.roleId" v-model="userForm.roleIds" :id="'role_' + role.roleId">
                                                <label class="form-check-label" :for="'role_' + role.roleId" :title="role.description">{{ role.roleName }}</label>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                                <div class="modal-footer">
                                    <button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>
                                    <button type="submit" class="btn btn-primary" :disabled="savingUser">Save</button>
                                </div>
                            </form>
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
