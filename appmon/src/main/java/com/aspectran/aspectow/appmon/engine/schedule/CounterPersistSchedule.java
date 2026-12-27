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
package com.aspectran.aspectow.appmon.engine.schedule;

import com.aspectran.aspectow.appmon.engine.manager.AppMonManager;
import com.aspectran.aspectow.appmon.engine.persist.counter.CounterPersist;
import com.aspectran.aspectow.appmon.engine.persist.counter.EventCount;
import com.aspectran.aspectow.appmon.engine.persist.counter.EventCountVO;
import com.aspectran.aspectow.appmon.engine.persist.counter.EventCounter;
import com.aspectran.aspectow.appmon.engine.persist.db.mapper.EventCountMapper;
import com.aspectran.core.activity.InstantAction;
import com.aspectran.core.component.bean.annotation.Autowired;
import com.aspectran.core.component.bean.annotation.Bean;
import com.aspectran.core.component.bean.annotation.Component;
import com.aspectran.core.component.bean.annotation.CronTrigger;
import com.aspectran.core.component.bean.annotation.Destroy;
import com.aspectran.core.component.bean.annotation.Initialize;
import com.aspectran.core.component.bean.annotation.Job;
import com.aspectran.core.component.bean.annotation.Request;
import com.aspectran.core.component.bean.annotation.Schedule;
import com.aspectran.core.context.rule.ScheduleRule;
import com.aspectran.mybatis.tx.SqlSessionTransactionTemplate;
import com.aspectran.mybatis.tx.TransactionDefinition;
import org.jspecify.annotations.NonNull;
import org.jspecify.annotations.Nullable;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;

/**
 * A scheduled job that periodically persists event counter data to the database.
 * It also initializes the counters from the database on startup and saves them on shutdown.
 *
 * <p>Created: 2025-02-12</p>
 */
@Component
@Bean
@Schedule(
    id = "counterPersistSchedule",
    scheduler = "appmonScheduler",
    cronTrigger = @CronTrigger(
        expression = "0 */" + CounterPersistSchedule.DEFAULT_SAMPLE_INTERVAL_IN_MINUTES + " * * * ?"
    ),
    jobs = {
        @Job(translet = "appmon/persist/counter/rollup.job")
    },
    isolated = true
)
public class CounterPersistSchedule {

    private static final Logger logger = LoggerFactory.getLogger(CounterPersistSchedule.class);

    public static final int DEFAULT_SAMPLE_INTERVAL_IN_MINUTES = 5; // every 5 minutes

    private final AppMonManager appMonManager;

    private final String nodeId;

    private final String groupId;

    private final CounterPersist counterPersist;

    private final EventCountMapper dao;

    @Nullable
    private final SqlSessionTransactionTemplate txTemplate;

    public CounterPersistSchedule(@NonNull AppMonManager appMonManager, EventCountMapper dao) {
        this(appMonManager, dao, null);
    }

    @Autowired(required = false)
    public CounterPersistSchedule(
            @NonNull AppMonManager appMonManager,
            EventCountMapper dao,
            @Nullable SqlSessionTransactionTemplate txTemplate) {
        this.appMonManager = appMonManager;
        this.nodeId = appMonManager.getNodeId();
        this.groupId = appMonManager.getGroupId();
        this.counterPersist = appMonManager.getPersistManager().getCounterPersist();
        this.dao = dao;
        this.txTemplate = txTemplate;
    }

    /**
     * Initializes the event counters by loading their last state from the database.
     * @throws Exception if initialization fails
     */
    @Initialize
    public void initialize() throws Exception {
        executeTransaction(TransactionDefinition.readOnly(), () -> {
            loadLastEventCounts();
            return null;
        });

        int interval = appMonManager.getCounterPersistInterval();
        if (interval > 0) {
            ScheduleRule scheduleRule = appMonManager.getActivityContext()
                    .getScheduleRuleRegistry().getScheduleRule("counterPersistSchedule");
            if (scheduleRule != null && scheduleRule.getTriggerExpressionParameters() != null) {
                String cronExpression = "0 */" + interval + " * * * ?";
                scheduleRule.getTriggerExpressionParameters().putValue("expression", cronExpression);
                logger.info("CounterPersistSchedule is dynamically set to run every {} minutes", interval);
            }
        }
    }

    /**
     * Persists the final event counts to the database on shutdown.
     */
    @Destroy
    public void destroy() {
        try {
            executeTransaction(TransactionDefinition.defaults(), () -> {
                rollupAndSave(false);
                return null;
            });
        } catch (Exception e) {
            logger.error("Failed to save last event count", e);
        }
    }

    /**
     * The main job method, called by the scheduler to roll up and save the counters.
     */
    @Request("appmon/persist/counter/rollup.job")
    public void rollup() {
        if (txTemplate != null) {
            txTemplate.executeWithoutResult(status -> rollupAndSave(true));
        } else {
            rollupAndSave(true);
        }
    }

    private void executeTransaction(@NonNull TransactionDefinition definition, @NonNull InstantAction<Void> action) {
        if (txTemplate != null) {
            txTemplate.execute(definition, status -> action.execute());
        } else {
            appMonManager.executeInActivity(action);
        }
    }

    private void loadLastEventCounts() throws Exception {
        for (EventCounter eventCounter : counterPersist.getEventCounterList()) {
            EventCountVO vo = dao.getLastEventCount(
                    nodeId, eventCounter.getAppId(), eventCounter.getEventId());
            if (vo != null) {
                eventCounter.reset(vo.getDatetime(), vo.getTotal(), vo.getDelta(), vo.getAux());
            } else {
                LocalDateTime datetime = getDatetime(false);
                eventCounter.reset(datetime, 0L, 0L, 0L);
            }
            eventCounter.initialize();
        }
    }

    private void rollupAndSave(boolean scheduled) {
        LocalDateTime datetime = getDatetime(scheduled);
        LocalDateTime hourlyDt = datetime.truncatedTo(ChronoUnit.HOURS);
        EventCountVO eventCountVO = null;
        for (EventCounter eventCounter : counterPersist.getEventCounterList()) {
            eventCounter.rollup(datetime);
            EventCount eventCount = eventCounter.getEventCount();
            if (eventCount.isUpdated()) {
                if (eventCountVO == null) {
                    eventCountVO = createEventCountVO(datetime);
                }
                eventCountVO.setInstanceId(eventCounter.getAppId());
                eventCountVO.setEventId(eventCounter.getEventId());
                eventCountVO.setTotal(eventCount.getTallied().getTotal());
                eventCountVO.setDelta(eventCount.getTallied().getDelta());
                eventCountVO.setAux(eventCount.getTallied().getAux());

                eventCountVO.setDatetime(datetime);
                dao.updateLastEventCount(eventCountVO);
                dao.insertEventCount(eventCountVO);

                eventCountVO.setDatetime(hourlyDt);
                dao.insertEventCountHourly(eventCountVO);
            }
        }
    }

    @NonNull
    private LocalDateTime getDatetime(boolean scheduled) {
        Instant instant = Instant.now().truncatedTo(ChronoUnit.MINUTES);
        int interval = appMonManager.getCounterPersistInterval();
        if (!scheduled && interval > 0) {
            int next = instant.atZone(ZoneOffset.UTC).getMinute() + interval;
            int offset = interval - next % interval;
            instant = instant.plus(offset, ChronoUnit.MINUTES);
        }
        return LocalDateTime.ofInstant(instant, ZoneOffset.UTC);
    }

    @NonNull
    private EventCountVO createEventCountVO(@NonNull LocalDateTime datetime) {
        EventCountVO eventCountVO = new EventCountVO();
        eventCountVO.setNodeId(nodeId);
        eventCountVO.setGroupId(groupId);
        eventCountVO.setDatetime(datetime);
        return eventCountVO;
    }

}
