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
package com.aspectran.aspectow.console.auth;

import com.aspectran.aspectow.appmon.common.support.IPCountryResolver;
import com.aspectran.aspectow.console.common.model.IpBindingMode;
import com.aspectran.core.activity.HintParameters;
import com.aspectran.core.activity.Translet;
import com.aspectran.core.adapter.SessionAdapter;
import com.aspectran.core.component.bean.annotation.Aspect;
import com.aspectran.core.component.bean.annotation.Autowired;
import com.aspectran.core.component.bean.annotation.Before;
import com.aspectran.core.component.bean.annotation.Component;
import com.aspectran.core.component.bean.annotation.Joinpoint;
import com.aspectran.core.component.bean.annotation.Profile;
import com.aspectran.utils.StringUtils;
import com.aspectran.web.support.http.HttpHeaders;
import com.aspectran.web.support.http.MediaType;
import com.aspectran.web.support.rest.response.FailureResponse;
import com.aspectran.web.support.util.WebUtils;
import org.jspecify.annotations.NonNull;

import java.util.Objects;
import java.util.Optional;

/**
 * Aspect that checks if a user has sufficient roles/permissions to access the requested resource.
 *
 * <p>Created: 2026/06/25</p>
 */
@Component
@Profile("[console.ui, console.custom-ui]")
@Aspect(
        id = "AccessControlAspect",
        order = 2
)
@Joinpoint(
        pointcut = {
                "+: /**",
                "-: /auth/**",
                "-: /",
                "-: /nodes/**/ping",
                "-: /nodes/**/polling/**"
        }
)
public class AccessControlAspect {

    private final IPCountryResolver ipCountryResolver;

    @Autowired
    public AccessControlAspect(Optional<IPCountryResolver> ipCountryResolver) {
        this.ipCountryResolver = ipCountryResolver.orElse(null);
    }

    @Before
    public void checkPermission(@NonNull Translet translet) {
        if (translet.isResponseReserved()) {
            return;
        }

        SessionAdapter sessionAdapter = translet.getSessionAdapter();
        UserInfo userInfo;
        try {
            userInfo = sessionAdapter.getAttribute(UserInfo.USERINFO_KEY);
        } catch (IllegalStateException e) {
            accessDenied(translet);
            return;
        }
        if (userInfo == null) {
            return;
        }

        // Validate Session IP Binding (Session Hijacking Protection)
        if (!isIpBindingValid(translet, userInfo)) {
            LoginActivity.invalidateSession(sessionAdapter, true);
            accessDenied(translet);
            return;
        }

        String requestName = translet.getRequestName();
        boolean hasAccess = true;

        if (requestName.startsWith("/user")) {
            if (requestName.equals("/user/login-history") || requestName.equals("/user/login-history/init")) {
                hasAccess = true;
            } else if (userInfo.hasRole("DEMO")) {
                if (requestName.equals("/user/save") ||
                        requestName.equals("/user/delete") ||
                        requestName.equals("/user/role/save-permissions")) {
                    hasAccess = false;
                } else {
                    hasAccess = true;
                }
            } else {
                hasAccess = (userInfo.hasPermission("USER_MANAGE") || userInfo.hasRole("SUPER_ADMIN"));
            }
        } else if (requestName.startsWith("/cluster/commands") ||
                requestName.startsWith("/commands")) {
            hasAccess = (userInfo.hasPermission("COMMAND_EXECUTE") || userInfo.hasRole("SUPER_ADMIN"));
        } else if ((requestName.startsWith("/cluster/nodes/") &&
                (requestName.endsWith("/restart") || requestName.endsWith("/restart-service") || requestName.endsWith("/restart-server") || requestName.endsWith("/pause") || requestName.endsWith("/resume"))) ||
                requestName.equals("/cluster/nodes/bulk-action")) {
            hasAccess = ((userInfo.hasPermission("NODE_MANAGE") && !userInfo.hasRole("DEMO")) || userInfo.hasRole("SUPER_ADMIN"));
        } else if (requestName.startsWith("/cluster/build/execute") ||
                requestName.startsWith("/cluster/build/cancel")) {
            hasAccess = ((userInfo.hasPermission("BUILD_EXECUTE") && !userInfo.hasRole("DEMO")) || userInfo.hasRole("SUPER_ADMIN"));
        } else if (requestName.startsWith("/cluster/build")) {
            hasAccess = (userInfo.hasPermission("BUILD_VIEW") ||
                    userInfo.hasPermission("BUILD_EXECUTE") ||
                    userInfo.hasRole("SUPER_ADMIN") ||
                    userInfo.hasRole("ADMIN") ||
                    userInfo.hasRole("DEMO"));
        } else if (requestName.startsWith("/cluster") ||
                requestName.startsWith("/scheduler") ||
                requestName.startsWith("/vault")) {
            if (requestName.equals("/vault/encryption-password")) {
                hasAccess = userInfo.hasRole("SUPER_ADMIN");
            } else {
                hasAccess = (userInfo.hasRole("SUPER_ADMIN") ||
                        userInfo.hasRole("ADMIN") ||
                        userInfo.hasRole("DEMO"));
            }
        } else if (requestName.startsWith("/appmon")) {
            hasAccess = (userInfo.hasPermission("MONITOR_VIEW") ||
                    userInfo.hasRole("SUPER_ADMIN") ||
                    userInfo.hasRole("ADMIN") ||
                    userInfo.hasRole("DEMO"));
        } else if (requestName.startsWith("/framework/logging/")) {
            if (requestName.equals("/framework/logging/level") ||
                    requestName.equals("/framework/logging/reset") ||
                    requestName.equals("/framework/logging/group-level") ||
                    requestName.equals("/framework/logging/group-reset")) {
                hasAccess = ((userInfo.hasRole("SUPER_ADMIN") || userInfo.hasRole("ADMIN")) &&
                        !userInfo.hasRole("DEMO"));
            } else {
                hasAccess = (userInfo.hasRole("SUPER_ADMIN") ||
                        userInfo.hasRole("ADMIN") ||
                        userInfo.hasRole("VIEWER") ||
                        userInfo.hasRole("DEMO"));
            }
        } else if (requestName.startsWith("/framework")) {
            hasAccess = (userInfo.hasRole("SUPER_ADMIN") ||
                    userInfo.hasRole("ADMIN") ||
                    userInfo.hasRole("VIEWER") ||
                    userInfo.hasRole("DEMO"));
        } else if (requestName.startsWith("/admin")) {
            if (userInfo.hasRole("DEMO")) {
                hasAccess = !requestName.equals("/admin/notification/regenerate-key") &&
                        !requestName.equals("/admin/notification/delete-subscription") &&
                        !requestName.equals("/admin/notification/prune-stale") &&
                        !requestName.equals("/admin/notification/save-thresholds");
            } else {
                hasAccess = userInfo.hasRole("SUPER_ADMIN");
            }
        }

        if (!hasAccess) {
            accessDenied(translet);
        }
    }

    private boolean isIpBindingValid(@NonNull Translet translet, @NonNull UserInfo userInfo) {
        IpBindingMode mode = IpBindingMode.resolve(userInfo.getIpBindingMode());
        if (mode == IpBindingMode.NONE) {
            return true;
        }

        String currentIp = WebUtils.getRemoteAddr(translet);
        if (!StringUtils.hasText(userInfo.getLoginIp()) || userInfo.getLoginIp().equals(currentIp)) {
            return true;
        }
        if (mode == IpBindingMode.STRICT) {
            return false;
        }

        // RELAXED mode: allow IP change if User-Agent and country code match
        String currentUserAgent = translet.getRequestAdapter().getHeader(HttpHeaders.USER_AGENT);
        if (!Objects.equals(userInfo.getUserAgent(), currentUserAgent)) {
            return false;
        }
        if (ipCountryResolver != null) {
            String currentCountryCode = (currentIp != null ? ipCountryResolver.resolveCountryCode(currentIp) : null);
            if (!Objects.equals(userInfo.getCountryCode(), currentCountryCode)) {
                return false;
            }
        }
        return true;
    }

    private void accessDenied(@NonNull Translet translet) {
        HintParameters hint = translet.peekHint("layout");
        if (hint != null && "popup".equals(hint.getString("layout"))) {
            translet.transform(new FailureResponse().forbidden());
            return;
        }
        if (WebUtils.isAcceptContentTypes(translet, MediaType.TEXT_HTML)) {
            translet.redirect("/");
        } else {
            translet.transform(new FailureResponse().forbidden());
        }
    }

}
