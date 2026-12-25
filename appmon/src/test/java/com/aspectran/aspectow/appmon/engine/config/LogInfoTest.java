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
package com.aspectran.aspectow.appmon.engine.config;

import com.aspectran.aspectow.appmon.engine.relay.CommandOptions;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * Test case for {@link LogInfo} and {@link CommandOptions} toggle commands.
 */
class LogInfoTest {

    @Test
    void testEnabledDefaultsToTrueAndSupportsExplicitFalse() throws Exception {
        String defaultApon = """
                id: app
                file: /logs/app.log
                """;
        LogInfo defaultLog = new LogInfo();
        defaultLog.readFrom(defaultApon);
        assertFalse(defaultLog.hasEnabled());
        assertTrue(defaultLog.isEnabled());

        String disabledApon = """
                id: access
                file: /logs/access.log
                enabled: false
                """;
        LogInfo disabledLog = new LogInfo();
        disabledLog.readFrom(disabledApon);
        assertTrue(disabledLog.hasEnabled());
        assertFalse(disabledLog.isEnabled());
    }

    @Test
    void testCommandOptionsParsesSqlAndLogToggleCommands() throws Exception {
        CommandOptions sqlCmd = new CommandOptions();
        sqlCmd.parseCommand("command:setSqlEnabled;appId:petclinic;enabled:false;nodeId:node1");
        assertEquals(CommandOptions.COMMAND_SET_SQL_ENABLED, sqlCmd.getCommand());
        assertEquals("petclinic", sqlCmd.getAppId());
        assertTrue(sqlCmd.hasEnabled());
        assertFalse(sqlCmd.isEnabled());

        CommandOptions logCmd = new CommandOptions();
        logCmd.parseCommand("command:setLogEnabled;appId:jpetstore;enabled:true;nodeId:node1");
        assertEquals(CommandOptions.COMMAND_SET_LOG_ENABLED, logCmd.getCommand());
        assertEquals("jpetstore", logCmd.getAppId());
        assertTrue(logCmd.hasEnabled());
        assertTrue(logCmd.isEnabled());
    }

}
