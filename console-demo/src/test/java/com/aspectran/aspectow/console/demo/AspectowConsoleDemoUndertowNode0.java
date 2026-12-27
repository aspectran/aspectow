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
package com.aspectran.aspectow.console.demo;

import com.aspectran.shell.jline.JLineAspectranShell;
import com.aspectran.utils.ResourceUtils;

import java.io.File;
import java.io.IOException;

import static com.aspectran.aspectow.node.manager.NodeManagerBuilder.MY_CONSOLE_PROPERTY;
import static com.aspectran.aspectow.node.manager.NodeManagerBuilder.MY_NODE_ID_PROPERTY;
import static com.aspectran.aspectow.node.manager.NodeManagerBuilder.MY_ROUTE_ID_PROPERTY;
import static com.aspectran.core.context.config.AspectranConfig.BASE_PATH_PROPERTY;
import static com.aspectran.core.context.config.AspectranConfig.COMMANDS_PATH_PROPERTY;
import static com.aspectran.core.context.config.AspectranConfig.LOGS_DIR_PROPERTY;
import static com.aspectran.core.context.config.AspectranConfig.TEMP_PATH_PROPERTY;
import static com.aspectran.core.context.config.AspectranConfig.WORK_PATH_PROPERTY;

/**
 * Main entry point for the Undertow-based console node application.
 */
public class AspectowConsoleDemoUndertowNode0 {

    public static void main(String[] args) {
        try {
            File baseDir = new File(ResourceUtils.getResourceAsFile(""), "../../app");
            File logsDir = new File(baseDir, "logs");
            File tempDir = new File(baseDir, "temp");
            File workDir = new File(baseDir, "work");
            File cmdDir = new File(baseDir, "cmd");

            System.setProperty(MY_NODE_ID_PROPERTY, "dev-console-node1");
            System.setProperty(MY_ROUTE_ID_PROPERTY, "n0");
            System.setProperty(MY_CONSOLE_PROPERTY, "true"); // This node is a console-dedicated node.
            System.setProperty(BASE_PATH_PROPERTY, baseDir.getCanonicalPath()); // for logging configuration
            System.setProperty(LOGS_DIR_PROPERTY, logsDir.getCanonicalPath()); // for logging configuration
            System.setProperty(WORK_PATH_PROPERTY, workDir.getCanonicalPath());
            System.setProperty(TEMP_PATH_PROPERTY, tempDir.getCanonicalPath());
            System.setProperty(COMMANDS_PATH_PROPERTY, cmdDir.getCanonicalPath());
            System.setProperty("tow.server.listener.http.port", "8082");
            System.setProperty("tow.context.root.session.cookieName", "JSESSIONID_8082");
            System.setProperty("tow.context.console.session.cookieName", "JSESSIONID_8082");
            System.setProperty("aspectow.console.config.db.h2.path_explicit", "~/aspectow-console-demo");
            System.setProperty("aspectran.profiles.active", "dev,gateway,console.custom-ui,undertow");
            System.setProperty("aspectran.profiles.base.console", "dev,h2,console.custom-ui,console.sql-profiling,undertow");

            JLineAspectranShell.main(new String[] { baseDir.getCanonicalPath(), "config/aspectran-config.apon" });
        } catch (IOException e) {
            e.printStackTrace(System.err);
        }
    }

}
