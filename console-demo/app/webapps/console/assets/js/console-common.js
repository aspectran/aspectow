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

/*
 * @version 4.5
 * @last-modified 2026-12-09
 */

/**
 * Parses various date value representations (ISO string, epochSecond object,
 * timestamp number, or Dayjs/Date) into a Day.js instance in the client's local time zone.
 * @param {*} dateVal - The date value to parse.
 * @returns {object|null} The parsed Day.js instance, or null if invalid/empty.
 */
function parseToDayjs(dateVal) {
    if (!dateVal) return null;
    if (typeof dayjs === 'undefined') return null;

    if (typeof dateVal === 'object' && dateVal !== null) {
        if (dateVal.year !== undefined && dateVal.monthValue !== undefined && dateVal.dayOfMonth !== undefined) {
            const pad = n => String(n).padStart(2, '0');
            const iso = `${dateVal.year}-${pad(dateVal.monthValue)}-${pad(dateVal.dayOfMonth)}T${pad(dateVal.hour || 0)}:${pad(dateVal.minute || 0)}:${pad(dateVal.second || 0)}`;
            return (typeof dayjs.utc === 'function') ? dayjs.utc(iso).local() : dayjs(iso);
        }
        if (dateVal.epochSecond !== undefined) {
            return (typeof dayjs.unix === 'function') ? dayjs.unix(dateVal.epochSecond).local() : dayjs(dateVal.epochSecond * 1000);
        }
    }
    if (typeof dateVal === 'number') {
        return dayjs(dateVal);
    }
    if (typeof dateVal === 'string') {
        return (typeof dayjs.utc === 'function') ? dayjs.utc(dateVal).local() : dayjs(dateVal);
    }
    const d = dayjs(dateVal);
    return (d && d.isValid()) ? d : null;
}

/**
 * Formats a date value into the client's local time zone.
 * @param {*} dateVal - The date value to format.
 * @param {string} [format='YYYY-MM-DD HH:mm:ss'] - The Day.js format string.
 * @returns {string} The formatted local date/time string, or '-' if invalid/empty.
 */
function formatDateTime(dateVal, format = 'YYYY-MM-DD HH:mm:ss') {
    if (!dateVal) return '-';
    if (typeof dayjs === 'undefined') return String(dateVal);

    const d = parseToDayjs(dateVal);
    return (d && d.isValid()) ? d.format(format) : String(dateVal);
}

/**
 * Calculates relative time difference and returns detailed time metadata.
 * @param {*} dateVal - The date value to inspect.
 * @param {object} [options] - Formatting options.
 * @param {string} [options.lang='auto'] - Language ('ko', 'en', or 'auto').
 * @returns {object} Object containing relativeTime, fullTime, standardTime, daysDiff, minutesDiff, hoursDiff.
 */
function getRelativeTimeInfo(dateVal, options = {}) {
    const d = parseToDayjs(dateVal);
    if (!d || !d.isValid()) {
        return {
            fullTime: '-',
            standardTime: '-',
            relativeTime: '-',
            daysDiff: 999,
            minutesDiff: 999999,
            hoursDiff: 99999
        };
    }

    const fullTime = (typeof d.format === 'function') ? d.format('LLL') : String(dateVal);
    const standardTime = (typeof d.format === 'function') ? d.format('YYYY-MM-DD HH:mm:ss') : String(dateVal);
    const now = dayjs();
    const diffMinutes = Math.max(0, now.diff(d, 'minute'));
    const diffHours = Math.max(0, now.diff(d, 'hour'));
    const diffDays = Math.max(0, now.diff(d, 'day'));

    const isKo = options.lang === 'ko' || (options.lang !== 'en' && typeof navigator !== 'undefined' && navigator.language && navigator.language.startsWith('ko'));

    let relativeTime = '';
    if (diffMinutes < 1) {
        relativeTime = isKo ? '방금 전' : 'Just now';
    } else if (diffMinutes < 60) {
        relativeTime = `${diffMinutes}m ago`;
    } else if (diffHours < 24) {
        relativeTime = `${diffHours}h ago`;
    } else {
        relativeTime = `${diffDays}d ago`;
    }

    return {
        fullTime: fullTime,
        standardTime: standardTime,
        relativeTime: relativeTime,
        daysDiff: diffDays,
        minutesDiff: diffMinutes,
        hoursDiff: diffHours
    };
}

/**
 * Returns a human-readable relative time string (e.g. '방금 전', 'Just now', '5m ago', '3h ago', '2d ago', '45d ago').
 * @param {*} dateVal - The date value to format.
 * @param {object} [options] - Formatting options.
 * @returns {string} The relative time string, or '-' if invalid.
 */
function formatRelativeTime(dateVal, options = {}) {
    return getRelativeTimeInfo(dateVal, options).relativeTime;
}

/**
 * Gets a cookie value by name.
 * @param {string} name - Cookie name
 * @returns {string|null} Cookie value or null
 */
function getCookie(name) {
    const nameEQ = name + "=";
    const ca = document.cookie.split(';');
    for (let i = 0; i < ca.length; i++) {
        let c = ca[i];
        while (c.charAt(0) === ' ') c = c.substring(1, c.length);
        if (c.indexOf(nameEQ) === 0) {
            const raw = c.substring(nameEQ.length, c.length);
            try {
                return decodeURIComponent(raw);
            } catch {
                return raw;
            }
        }
    }
    return null;
}

/**
 * Sets a cookie with Lax same-site attribute.
 * @param {string} name - Cookie name
 * @param {string} value - Cookie value
 * @param {number} [days] - Number of days to expire
 */
function setCookie(name, value, days) {
    let expires = "";
    if (days) {
        const date = new Date();
        date.setTime(date.getTime() + (days * 24 * 60 * 60 * 1000));
        expires = "; expires=" + date.toUTCString();
    }
    const encoded = (value !== null && value !== undefined) ? encodeURIComponent(value) : "";
    document.cookie = name + "=" + encoded + expires + "; path=/; SameSite=Lax";
}

/**
 * Returns client IANA time zone identifier (e.g. 'Asia/Seoul').
 * @returns {string} Client time zone
 */
function getClientTimeZone() {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch (e) {
        return 'UTC';
    }
}

/**
 * Calculates optimal page size based on available window height.
 * @param {number} [reservedHeight=310]
 * @param {number} [rowHeight=41]
 * @returns {number} Calculated page size (5~50)
 */
function calculateAutoPageSize(reservedHeight = 310, rowHeight = 41) {
    const availableHeight = window.innerHeight - reservedHeight;
    let count = Math.floor(availableHeight / rowHeight);
    if (count < 5) count = 5;
    if (count > 50) count = 50;
    return count;
}

/**
 * Checks whether the current environment is PWA standalone mode or mobile screen.
 * @returns {boolean}
 */
function isPwaOrMobile() {
    return window.matchMedia('(display-mode: standalone)').matches
        || window.matchMedia('(display-mode: fullscreen)').matches
        || window.matchMedia('(display-mode: minimal-ui)').matches
        || window.navigator.standalone === true
        || window.innerWidth <= 768;
}

/**
 * Common console popup opener.
 * Delegates to smart window.open configured in base-head.html.
 *
 * @param {string} url - Target URL
 * @param {string} [name='consolePopup'] - Window name
 * @param {string} [features] - Window features
 * @returns {Window|null}
 */
function openConsolePopup(url, name = 'consolePopup', features) {
    if (!features) {
        const width = Math.min(1450, window.screen.width * 0.9);
        const height = Math.min(950, window.screen.height * 0.85);
        const left = (window.screen.width - width) / 2;
        const top = (window.screen.height - height) / 2;
        features = `width=${width},height=${height},top=${top},left=${left},scrollbars=yes,resizable=yes`;
    }
    return window.open(url, name, features);
}

/**
 * Closes the current popup window or navigates back in PWA/mobile mode.
 * Delegates to smart window.close configured in base-head.html.
 */
function closePopup() {
    window.close();
}

/**
 * Checks whether the current page is rendered inside a popup layout.
 * @returns {boolean}
 */
function isPopupLayout() {
    return document.body && document.body.classList.contains('popup')
        || new URLSearchParams(window.location.search).get('layout') === 'popup';
}
