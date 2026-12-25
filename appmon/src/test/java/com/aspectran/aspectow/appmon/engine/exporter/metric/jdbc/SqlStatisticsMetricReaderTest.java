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
package com.aspectran.aspectow.appmon.engine.exporter.metric.jdbc;

import com.aspectran.aspectow.appmon.engine.config.MetricInfo;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterManager;
import com.aspectran.aspectow.appmon.engine.exporter.ExporterType;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlCommandType;
import com.aspectran.aspectow.appmon.engine.exporter.event.sql.SqlExecutionStatistics;
import com.aspectran.aspectow.appmon.engine.exporter.metric.MetricData;
import com.aspectran.utils.apon.Parameters;
import com.aspectran.utils.apon.VariableParameters;
import org.junit.jupiter.api.Test;

import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for {@link SqlStatisticsMetricReader}.
 */
class SqlStatisticsMetricReaderTest {

    @Test
    void testIntervalDeltasZeroDropAndIdleSuppression() throws Exception {
        SqlExecutionStatistics mainStats = SqlExecutionStatistics.Registry.register("shop.main", 100L);
        SqlExecutionStatistics auditStats = SqlExecutionStatistics.Registry.register("shop.audit", 100L);

        try {
            ExporterManager exporterManager = new ExporterManager(ExporterType.METRIC, null, "shop");
            MetricInfo metricInfo = new MetricInfo();
            metricInfo.setMetricId("shop-sql");
            metricInfo.setTitle("Shop SQL");
            metricInfo.setSampleInterval(1000);
            metricInfo.setExportInterval(1000);
            Parameters params = new VariableParameters();
            params.putValue("statistics", "shop.*");
            metricInfo.setParameters(params);

            SqlStatisticsMetricReader reader = new SqlStatisticsMetricReader(exporterManager, metricInfo);
            reader.init();
            reader.start();

            // Record some executions across both data sources
            mainStats.recordConnectionAcquire(TimeUnit.MILLISECONDS.toNanos(10), false);
            mainStats.recordSql(SqlCommandType.SELECT, TimeUnit.MILLISECONDS.toNanos(40), false);
            auditStats.recordSql(SqlCommandType.INSERT, TimeUnit.MILLISECONDS.toNanos(120), true);

            Thread.sleep(20L);
            assertTrue(reader.hasChanges());

            // Even getMetricData(true) returns current interval data (ignores 'greater')
            MetricData first = reader.getMetricDataIfChanged();
            assertNotNull(first);
            assertEquals("{qps}/s", first.toJson().contains("\"format\":\"{qps}/s\"") ? "{qps}/s" : null);
            assertTrue((double) first.getData("qps") > 0.0);
            assertEquals(120.0, (double) first.getData("maxMs"));
            assertEquals(80.0, (double) first.getData("avgMs"));
            assertEquals(10.0, (double) first.getData("poolWaitMs"));
            assertEquals(1L, first.getData("slow"));
            assertEquals(1L, first.getData("errors"));

            // Next tick with no activity emits 0/s once so sparklines drop to zero
            Thread.sleep(10L);
            MetricData dropToZero = reader.getMetricDataIfChanged();
            assertNotNull(dropToZero);
            assertEquals(0.0, (double) dropToZero.getData("qps"));

            // Subsequent idle tick suppresses redundant 0/s emissions
            assertFalse(reader.hasChanges());
            assertNull(reader.getMetricDataIfChanged());

            reader.stop();
        } finally {
            SqlExecutionStatistics.Registry.release("shop.main", mainStats);
            SqlExecutionStatistics.Registry.release("shop.audit", auditStats);
        }
    }

}
