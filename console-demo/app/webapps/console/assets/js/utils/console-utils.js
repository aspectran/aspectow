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
 * Shared ES module utilities for Aspectow Console Vue apps.
 */

export function readSsrInitialState(elementId = 'initial-state') {
    const el = document.getElementById(elementId);
    if (!el) return null;
    try {
        return JSON.parse(el.textContent || '{}');
    } catch (err) {
        console.warn(`Failed to parse #${elementId} JSON:`, err);
        return null;
    }
}

export function getCookie(name) {
    if (typeof window.getCookie === 'function') {
        return window.getCookie(name);
    }
    const prefix = name + '=';
    for (const part of document.cookie.split(';')) {
        const c = part.trim();
        if (c.startsWith(prefix)) {
            const raw = c.substring(prefix.length);
            try {
                return decodeURIComponent(raw);
            } catch {
                return raw;
            }
        }
    }
    return null;
}

export function setCookie(name, value, days = 365) {
    if (typeof window.setCookie === 'function') {
        window.setCookie(name, value, days);
        return;
    }
    const expires = days ? `; expires=${new Date(Date.now() + days * 86400000).toUTCString()}` : '';
    const encoded = (value !== null && value !== undefined) ? encodeURIComponent(value) : '';
    document.cookie = `${name}=${encoded}${expires}; path=/; SameSite=Lax`;
}

export function getClientTimeZone() {
    if (typeof window.getClientTimeZone === 'function') {
        return window.getClientTimeZone();
    }
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
        return 'UTC';
    }
}

export function calcAutoPageSize(rowHeight = 41, reservedHeight = 310) {
    if (typeof window.calculateAutoPageSize === 'function') {
        return window.calculateAutoPageSize(reservedHeight, rowHeight);
    }
    const vh = window.innerHeight || 800;
    const available = Math.max(200, vh - reservedHeight);
    return Math.max(5, Math.min(50, Math.floor(available / rowHeight)));
}

export function formatDateTime(val, format = 'YYYY-MM-DD HH:mm:ss') {
    if (!val) return '-';
    if (typeof window.formatDateTime === 'function') {
        return window.formatDateTime(val, format);
    }
    if (typeof window.parseToDayjs === 'function') {
        const d = window.parseToDayjs(val);
        if (d && d.isValid()) return d.format(format);
    }
    const d = new Date(val);
    if (isNaN(d.getTime())) return String(val);
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function getRelativeTimeInfo(val, options = {}) {
    if (typeof window.getRelativeTimeInfo === 'function') {
        return window.getRelativeTimeInfo(val, options);
    }
    return {
        fullTime: formatDateTime(val),
        standardTime: formatDateTime(val),
        relativeTime: formatDateTime(val),
        daysDiff: 999
    };
}

export function formatTime(val, mode = 'full') {
    if (!val) return '-';
    if (mode === 'both') {
        const dt = formatDateTime(val, 'YYYY-MM-DD HH:mm');
        const rel = typeof window.formatRelativeTime === 'function' ? window.formatRelativeTime(val) : '';
        return (dt && rel && rel !== '-') ? `${dt} (${rel})` : dt;
    }
    if (mode === 'relative' || mode === true) {
        if (typeof window.formatRelativeTime === 'function') {
            const rel = window.formatRelativeTime(val);
            if (rel && rel !== '-') return rel;
        }
        return formatDateTime(val);
    }
    if (mode === 'smart') {
        const info = getRelativeTimeInfo(val);
        if (info.daysDiff <= 7 && info.relativeTime && info.relativeTime !== '-') {
            return info.relativeTime;
        }
        return formatDateTime(val, 'YYYY-MM-DD');
    }
    return formatDateTime(val);
}

export function maskIpForDemo(ip, isDemo) {
    if (!ip) return '';
    if (!isDemo) return ip;
    if (ip.includes('.')) {
        return ip.replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)/g, '$1.$2.*.*');
    }
    if (ip.includes(':')) {
        return ip.replace(/(:[^:]*){1,4}$/, ':*:*:*:*');
    }
    return '***';
}
