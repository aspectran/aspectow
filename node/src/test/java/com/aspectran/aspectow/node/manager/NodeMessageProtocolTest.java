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
package com.aspectran.aspectow.node.manager;

import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

/**
 * Test cases for {@link NodeMessageProtocol}.
 *
 * <p>Created: 2026-12-30</p>
 */
class NodeMessageProtocolTest {

    @Test
    void testGetPollingSessionCookieName() {
        assertEquals("APPMON_PSID_node1",
                NodeMessageProtocol.getPollingSessionCookieName("APPMON_PSID", "node1"));
        assertEquals("CONSOLE_CMD_PSID_dev-node_1",
                NodeMessageProtocol.getPollingSessionCookieName("CONSOLE_CMD_PSID", "dev-node_1"));
        assertEquals("APPMON_PSID_a1b2c3_group1",
                NodeMessageProtocol.getPollingSessionCookieName("APPMON_PSID", "a1b2c3@group1"));
        assertEquals("APPMON_PSID",
                NodeMessageProtocol.getPollingSessionCookieName("APPMON_PSID", null));
        assertEquals("APPMON_PSID",
                NodeMessageProtocol.getPollingSessionCookieName("APPMON_PSID", "  "));
    }

}
