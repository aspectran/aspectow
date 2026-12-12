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
package com.aspectran.aspectow.console.common.model;

import com.aspectran.utils.ToStringBuilder;

import java.io.Serial;
import java.io.Serializable;
import java.time.Instant;

/**
 * Entity representing user notification preferences.
 *
 * <p>Created: 2026-11-17</p>
 */
public class UserNotificationSetting implements Serializable {

    @Serial
    private static final long serialVersionUID = 1L;

    private Long userId;
    private String pushEnabled = "Y";
    private String notifyNodeStatus = "Y";
    private String notifySchedulerFail = "Y";
    private String notifyBuildResult = "Y";
    private String notifySecurityAlert = "Y";
    private String notifyCommandFinish = "Y";
    private Instant createdAt;
    private Instant updatedAt;

    public Long getUserId() {
        return userId;
    }

    public void setUserId(Long userId) {
        this.userId = userId;
    }

    public String getPushEnabled() {
        return pushEnabled;
    }

    public void setPushEnabled(String pushEnabled) {
        this.pushEnabled = pushEnabled;
    }

    public boolean isPushAlertEnabled() {
        return "Y".equalsIgnoreCase(pushEnabled);
    }

    public String getNotifyNodeStatus() {
        return notifyNodeStatus;
    }

    public void setNotifyNodeStatus(String notifyNodeStatus) {
        this.notifyNodeStatus = notifyNodeStatus;
    }

    public boolean isNotifyNodeStatusEnabled() {
        return "Y".equalsIgnoreCase(notifyNodeStatus);
    }

    public String getNotifySchedulerFail() {
        return notifySchedulerFail;
    }

    public void setNotifySchedulerFail(String notifySchedulerFail) {
        this.notifySchedulerFail = notifySchedulerFail;
    }

    public boolean isNotifySchedulerFailEnabled() {
        return "Y".equalsIgnoreCase(notifySchedulerFail);
    }

    public String getNotifyBuildResult() {
        return notifyBuildResult;
    }

    public void setNotifyBuildResult(String notifyBuildResult) {
        this.notifyBuildResult = notifyBuildResult;
    }

    public boolean isNotifyBuildResultEnabled() {
        return "Y".equalsIgnoreCase(notifyBuildResult);
    }

    public String getNotifySecurityAlert() {
        return notifySecurityAlert;
    }

    public void setNotifySecurityAlert(String notifySecurityAlert) {
        this.notifySecurityAlert = notifySecurityAlert;
    }

    public boolean isNotifySecurityAlertEnabled() {
        return "Y".equalsIgnoreCase(notifySecurityAlert);
    }

    public String getNotifyCommandFinish() {
        return notifyCommandFinish;
    }

    public void setNotifyCommandFinish(String notifyCommandFinish) {
        this.notifyCommandFinish = notifyCommandFinish;
    }

    public boolean isNotifyCommandFinishEnabled() {
        return "Y".equalsIgnoreCase(notifyCommandFinish);
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public void setCreatedAt(Instant createdAt) {
        this.createdAt = createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public void setUpdatedAt(Instant updatedAt) {
        this.updatedAt = updatedAt;
    }

    @Override
    public String toString() {
        ToStringBuilder tsb = new ToStringBuilder();
        tsb.append("userId", userId);
        tsb.append("pushEnabled", pushEnabled);
        tsb.append("notifyNodeStatus", notifyNodeStatus);
        tsb.append("notifySchedulerFail", notifySchedulerFail);
        tsb.append("notifyBuildResult", notifyBuildResult);
        tsb.append("notifySecurityAlert", notifySecurityAlert);
        tsb.append("notifyCommandFinish", notifyCommandFinish);
        tsb.append("createdAt", createdAt);
        tsb.append("updatedAt", updatedAt);
        return tsb.toString();
    }

}
