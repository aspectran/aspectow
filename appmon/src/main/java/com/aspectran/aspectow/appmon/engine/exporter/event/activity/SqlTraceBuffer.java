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
package com.aspectran.aspectow.appmon.engine.exporter.event.activity;

import org.jspecify.annotations.NonNull;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Fixed-size ring buffer retaining the most recent abnormal SQL traces as
 * pre-serialized JSON strings, paired with a per-second rate limiter.
 */
final class SqlTraceBuffer {

    private final String[] items;

    private final int maxTracesPerSecond;

    private int head;

    private int size;

    private long currentWindowSecond;

    private int currentWindowCount;

    private final AtomicLong dropped = new AtomicLong();

    SqlTraceBuffer(int capacity, int maxTracesPerSecond) {
        this.items = new String[Math.max(1, capacity)];
        this.maxTracesPerSecond = Math.max(1, maxTracesPerSecond);
    }

    /**
     * Checks whether a new trace may be emitted within the current 1-second window.
     * Increments the dropped counter when the rate limit is exceeded.
     * @param nowMillis current epoch time in milliseconds
     * @return {@code true} if emitting is permitted
     */
    synchronized boolean tryAcquireSlot(long nowMillis) {
        return tryAcquireSlot(nowMillis, maxTracesPerSecond);
    }

    /**
     * Checks whether a new trace may be emitted within the current 1-second window
     * against the specified per-second rate limit.
     * Increments the dropped counter when the rate limit is exceeded.
     * @param nowMillis current epoch time in milliseconds
     * @param limit effective per-second rate limit
     * @return {@code true} if emitting is permitted
     */
    synchronized boolean tryAcquireSlot(long nowMillis, int limit) {
        int effectiveLimit = Math.max(1, limit);
        long second = nowMillis / 1000L;
        if (second != currentWindowSecond) {
            currentWindowSecond = second;
            currentWindowCount = 0;
        }
        if (currentWindowCount >= effectiveLimit) {
            dropped.incrementAndGet();
            return false;
        }
        currentWindowCount++;
        return true;
    }

    /**
     * Adds a serialized trace JSON string to the ring buffer, overwriting the
     * oldest entry if the buffer is full.
     * @param traceJson the trace JSON string
     */
    synchronized void add(String traceJson) {
        if (traceJson == null) {
            return;
        }
        int capacity = items.length;
        int insertIndex = (head + size) % capacity;
        items[insertIndex] = traceJson;
        if (size < capacity) {
            size++;
        } else {
            head = (head + 1) % capacity;
        }
    }

    /**
     * Returns up to {@code limit} most recent traces in chronological order (oldest first).
     * @param limit maximum number of traces to return
     * @return list of serialized trace JSON strings
     */
    synchronized @NonNull List<String> recent(int limit) {
        if (size == 0 || limit <= 0) {
            return Collections.emptyList();
        }
        int count = Math.min(size, limit);
        int capacity = items.length;
        int startOffset = size - count;
        List<String> result = new ArrayList<>(count);
        for (int i = 0; i < count; i++) {
            int idx = (head + startOffset + i) % capacity;
            result.add(items[idx]);
        }
        return result;
    }

    long getDroppedCount() {
        return dropped.get();
    }

    synchronized void clear() {
        Arrays.fill(items, null);
        head = 0;
        size = 0;
        currentWindowCount = 0;
        dropped.set(0);
    }

}
