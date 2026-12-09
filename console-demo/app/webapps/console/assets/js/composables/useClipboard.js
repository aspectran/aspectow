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

import { ref, onUnmounted } from 'vue';

/**
 * Composable for copying text to the clipboard with temporary feedback state.
 * @param {number} resetDelayMs - Duration in milliseconds before resetting copied state
 */
export function useClipboard(resetDelayMs = 2000) {
    const copied = ref(false);
    let timerId = null;

    const copy = async (text) => {
        if (!text) return false;
        try {
            await navigator.clipboard.writeText(text);
            copied.value = true;
            if (timerId) clearTimeout(timerId);
            timerId = setTimeout(() => {
                copied.value = false;
                timerId = null;
            }, resetDelayMs);
            return true;
        } catch (err) {
            console.error('Failed to copy text to clipboard:', err);
            return false;
        }
    };

    onUnmounted(() => {
        if (timerId) {
            clearTimeout(timerId);
            timerId = null;
        }
    });

    return {
        copied,
        copy
    };
}
