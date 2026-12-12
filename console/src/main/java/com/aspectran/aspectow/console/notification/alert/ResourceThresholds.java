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
package com.aspectran.aspectow.console.notification.alert;

import com.aspectran.aspectow.console.common.service.SystemSettingService;
import org.jspecify.annotations.NonNull;

import java.io.Serial;
import java.io.Serializable;

/**
 * Holds the global CPU and memory alert thresholds and provides constants and validation helpers
 * for system resource monitoring.
 *
 * <p>Created: 2026-11-20</p>
 */
public class ResourceThresholds implements Serializable {

    @Serial
    private static final long serialVersionUID = 3249271314808578928L;

    /**
     * System setting key for the global CPU usage alert threshold.
     */
    public static final String CPU_THRESHOLD_KEY = "alert.cpu.threshold";

    /**
     * System setting key for the global memory usage alert threshold.
     */
    public static final String MEMORY_THRESHOLD_KEY = "alert.memory.threshold";

    /**
     * Minimum allowed resource alert threshold percentage (10%).
     */
    public static final int MIN_THRESHOLD = 10;

    /**
     * Maximum allowed resource alert threshold percentage (100%).
     */
    public static final int MAX_THRESHOLD = 100;

    /**
     * Default resource alert threshold percentage (85%).
     */
    public static final int DEFAULT_THRESHOLD = 85;

    /**
     * Default CPU alert threshold percentage.
     */
    public static final int DEFAULT_CPU_THRESHOLD = DEFAULT_THRESHOLD;

    /**
     * Default memory alert threshold percentage.
     */
    public static final int DEFAULT_MEMORY_THRESHOLD = DEFAULT_THRESHOLD;

    private int cpuThreshold = DEFAULT_CPU_THRESHOLD;

    private int memoryThreshold = DEFAULT_MEMORY_THRESHOLD;

    public int getCpuThreshold() {
        return cpuThreshold;
    }

    public void setCpuThreshold(int cpuThreshold) {
        this.cpuThreshold = cpuThreshold;
    }

    public int getMemoryThreshold() {
        return memoryThreshold;
    }

    public void setMemoryThreshold(int memoryThreshold) {
        this.memoryThreshold = memoryThreshold;
    }

    /**
     * Checks whether the given threshold percentage is within the valid range (10 to 100).
     * @param threshold the threshold value to validate
     * @return {@code true} if non-null and between {@value #MIN_THRESHOLD} and {@value #MAX_THRESHOLD}
     */
    public static boolean isValid(Integer threshold) {
        return threshold != null && threshold >= MIN_THRESHOLD && threshold <= MAX_THRESHOLD;
    }

    /**
     * Returns the threshold value if valid, or {@code defaultValue} otherwise.
     * @param threshold the threshold value to normalize
     * @param defaultValue the fallback default value
     * @return the normalized threshold percentage
     */
    public static int normalize(Integer threshold, int defaultValue) {
        return isValid(threshold) ? threshold : defaultValue;
    }

    /**
     * Resolves global resource thresholds from {@link SystemSettingService},
     * falling back to defaults when unavailable or unconfigured.
     * @param systemSettingService the system setting service (may be null)
     * @return the resolved {@link ResourceThresholds}
     */
    @NonNull
    public static ResourceThresholds resolve(SystemSettingService systemSettingService) {
        ResourceThresholds thresholds = new ResourceThresholds();
        if (systemSettingService != null) {
            try {
                int cpu = systemSettingService.getIntSettingValue(CPU_THRESHOLD_KEY, DEFAULT_CPU_THRESHOLD);
                int mem = systemSettingService.getIntSettingValue(MEMORY_THRESHOLD_KEY, DEFAULT_MEMORY_THRESHOLD);
                thresholds.setCpuThreshold(normalize(cpu, DEFAULT_CPU_THRESHOLD));
                thresholds.setMemoryThreshold(normalize(mem, DEFAULT_MEMORY_THRESHOLD));
            } catch (Exception e) {
                // Fall back to default thresholds
            }
        }
        return thresholds;
    }

}
