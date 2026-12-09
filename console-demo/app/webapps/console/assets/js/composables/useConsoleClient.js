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

import { onUnmounted } from 'vue';

/**
 * Composable for managing one or more ConsoleClient WebSocket/Long-Polling instances
 * with automatic cleanup on component unmount.
 * @param {string} basePath - Application context base path
 */
export function useConsoleClient(basePath = '') {
    const clients = [];

    const fetchToken = async () => {
        try {
            const response = await fetch(`${basePath}/cluster/token`);
            if (!response.ok) {
                throw new Error(`HTTP error ${response.status}`);
            }
            const res = await response.json();
            return res.success ? res.data : null;
        } catch (err) {
            console.error('Failed to fetch new token:', err);
            return null;
        }
    };

    const connectClient = (targetNode, callbacks = {}, activityPath = '') => {
        if (typeof ConsoleClient === 'undefined') {
            console.error('ConsoleClient is not loaded.');
            return null;
        }

        const client = new ConsoleClient(targetNode, {
            token: callbacks.token,
            subscribeParams: callbacks.subscribeParams,
            onBeforeConnect: callbacks.onBeforeConnect || fetchToken,
            onOpen: callbacks.onOpen,
            onClose: callbacks.onClose,
            onFailed: callbacks.onFailed,
            onRetry: callbacks.onRetry,
            onEstablished: callbacks.onEstablished,
            onMessage: callbacks.onMessage
        });

        clients.push(client);
        client.start(activityPath);
        return client;
    };

    const stopAll = () => {
        while (clients.length > 0) {
            const client = clients.pop();
            try {
                if (client && typeof client.stop === 'function') {
                    client.stop();
                }
            } catch (err) {
                console.warn('Error stopping ConsoleClient:', err);
            }
        }
    };

    onUnmounted(() => {
        stopAll();
    });

    return {
        fetchToken,
        connectClient,
        stopAll
    };
}
