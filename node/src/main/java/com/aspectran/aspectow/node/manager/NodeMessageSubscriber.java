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

import com.aspectran.aspectow.node.redis.RedisConnectionPool;
import com.aspectran.utils.logging.LoggingGroupHelper;
import com.aspectran.utils.thread.CustomizableThreadFactory;
import io.lettuce.core.RedisChannelHandler;
import io.lettuce.core.RedisConnectionStateListener;
import io.lettuce.core.pubsub.RedisPubSubAdapter;
import io.lettuce.core.pubsub.RedisPubSubListener;
import io.lettuce.core.pubsub.StatefulRedisPubSubConnection;
import org.jspecify.annotations.NonNull;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.net.SocketAddress;
import java.util.Queue;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ConcurrentMap;
import java.util.concurrent.CopyOnWriteArraySet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;

import static com.aspectran.aspectow.node.manager.NodeMessageProtocol.TYPE_CONTROL;
import static com.aspectran.aspectow.node.manager.NodeMessageProtocol.TYPE_RELAY;

/**
 * Listens to management control and transparent relay channels and notifies
 * registered listeners based on the message category.
 */
public class NodeMessageSubscriber extends RedisPubSubAdapter<String, String> implements RedisConnectionStateListener {

    private static final Logger logger = LoggerFactory.getLogger(NodeMessageSubscriber.class);

    private final String clusterId;

    private final String nodeId;

    private final RedisConnectionPool connectionPool;

    private final Set<NodeMessageListener> listeners = new CopyOnWriteArraySet<>();

    private final ExecutorService executorService = Executors.newCachedThreadPool(
            new CustomizableThreadFactory("node-msg-sub-")
    );

    private final ConcurrentMap<String, ChannelTaskQueue> channelQueues = new ConcurrentHashMap<>();

    private StatefulRedisPubSubConnection<String, String> pubSubConnection;

    private String defaultLoggingGroup;

    /**
     * Constructs a new NodeMessageSubscriber.
     * @param clusterId the cluster ID
     * @param nodeId the node ID
     * @param connectionPool the Redis connection pool
     */
    public NodeMessageSubscriber(String clusterId, String nodeId, RedisConnectionPool connectionPool) {
        this.clusterId = clusterId;
        this.nodeId = nodeId;
        this.connectionPool = connectionPool;
    }

    /**
     * Returns the default logging group name.
     * @return the default logging group name
     */
    public String getDefaultLoggingGroup() {
        return defaultLoggingGroup;
    }

    /**
     * Sets the default logging group name.
     * @param defaultLoggingGroup the default logging group name
     */
    public void setDefaultLoggingGroup(String defaultLoggingGroup) {
        this.defaultLoggingGroup = defaultLoggingGroup;
    }

    /**
     * Returns the node ID of this subscriber.
     * @return the node ID
     */
    public String getNodeId() {
        return nodeId;
    }

    /**
     * Adds a node message listener.
     * @param listener the listener to add
     */
    public void addListener(NodeMessageListener listener) {
        listeners.add(listener);
    }

    /**
     * Removes a node message listener.
     * @param listener the listener to remove
     */
    public void removeListener(NodeMessageListener listener) {
        listeners.remove(listener);
    }

    @Override
    public void message(String pattern, String channel, String message) {
        message(channel, message);
    }

    @Override
    public void message(@NonNull String channel, String message) {
        if (executorService.isShutdown()) {
            return;
        }
        ChannelTaskQueue taskQueue = channelQueues.computeIfAbsent(channel, k -> new ChannelTaskQueue());
        taskQueue.queue.offer(message);
        scheduleDrain(channel, taskQueue);
    }

    private void scheduleDrain(String channel, @NonNull ChannelTaskQueue taskQueue) {
        if (taskQueue.running.compareAndSet(false, true)) {
            try {
                executorService.submit(() -> drainChannelQueue(channel, taskQueue));
            } catch (RejectedExecutionException e) {
                taskQueue.running.set(false);
                logger.warn("Executor rejected task for channel '{}'", channel, e);
            }
        }
    }

    private void drainChannelQueue(String channel, @NonNull ChannelTaskQueue taskQueue) {
        while (true) {
            String msg = taskQueue.queue.poll();
            if (msg != null) {
                try {
                    dispatchMessage(channel, msg);
                } catch (Throwable t) {
                    logger.error("Error dispatching message for channel '{}'", channel, t);
                }
            } else {
                taskQueue.running.set(false);
                if (!taskQueue.queue.isEmpty() && taskQueue.running.compareAndSet(false, true)) {
                    continue;
                }
                break;
            }
        }
    }

    private void dispatchMessage(@NonNull String channel, String message) {
        // Expected patterns:
        // aspectow:cluster:control:<category>:<clusterId>:<nodeId>
        // aspectow:cluster:relay:<category>:<clusterId>:<nodeId>:<sessionId>
        // aspectow:cluster:relay:<category>:<clusterId>

        String[] parts = channel.split(":");
        if (parts.length < 5) {
            return;
        }

        String type = parts[2]; // control or relay
        String category = parts[3]; // appmon, commands, etc.

        if (parts.length == 5) {
            String targetClusterId = parts[4];
            if (!clusterId.equals(targetClusterId)) {
                return;
            }
            if (TYPE_RELAY.equals(type)) {
                for (NodeMessageListener listener : listeners) {
                    String listenerCategory = listener.getCategory();
                    if (listenerCategory == null || listenerCategory.equals(category)) {
                        setLoggingGroup();
                        try {
                            listener.onClusterRelayMessage(message);
                        } catch (Exception e) {
                            logger.error("Error processing cluster relay message from channel '{}'", channel, e);
                        } finally {
                            clearLoggingGroup();
                        }
                    }
                }
            }
            return;
        }

        String targetNodeId = parts[5]; // node ID
        String sessionId = (parts.length > 6 ? parts[6] : null); // session ID

        if (!nodeId.equals(targetNodeId)) {
            return;
        }

        if (TYPE_CONTROL.equals(type)) {
            for (NodeMessageListener listener : listeners) {
                String listenerCategory = listener.getCategory();
                if (listenerCategory == null || listenerCategory.equals(category)) {
                    setLoggingGroup();
                    try {
                        listener.onControlMessage(targetNodeId, message);
                    } catch (Exception e) {
                        logger.error("Error processing control message from channel '{}'", channel, e);
                    } finally {
                        clearLoggingGroup();
                    }
                }
            }
        } else if (TYPE_RELAY.equals(type)) {
            for (NodeMessageListener listener : listeners) {
                String listenerCategory = listener.getCategory();
                if (listenerCategory == null || listenerCategory.equals(category)) {
                    setLoggingGroup();
                    try {
                        if (sessionId != null) {
                            listener.onRelayMessage(targetNodeId, sessionId, message);
                        } else {
                            listener.onRelayMessage(targetNodeId, message);
                        }
                    } catch (Exception e) {
                        logger.error("Error processing relay message from channel '{}'", channel, e);
                    } finally {
                        clearLoggingGroup();
                    }
                }
            }
        }
    }

    /**
     * Starts the subscriber, establishing a connection and subscribing to the Redis pattern.
     */
    public void start() {
        pubSubConnection = connectionPool.getPubSubConnection();
        pubSubConnection.addListener((RedisPubSubListener<String, String>)this);
        pubSubConnection.addListener((RedisConnectionStateListener)this);

        String subscribePattern = NodeMessageProtocol.getClusterSubscriptionPattern(clusterId, nodeId);
        String clusterRelayPattern = NodeMessageProtocol.getClusterRelaySubscriptionPattern(clusterId);
        pubSubConnection.sync().psubscribe(subscribePattern, clusterRelayPattern);
        setLoggingGroup();
        try {
            logger.info("NodeMessageSubscriber initialized and subscribed to patterns: {}, {}",
                    subscribePattern, clusterRelayPattern);
        } finally {
            clearLoggingGroup();
        }
    }

    @Override
    public void onRedisConnected(RedisChannelHandler<?, ?> connection, SocketAddress socketAddress) {
        if (pubSubConnection != null && pubSubConnection.isOpen()) {
            try {
                String subscribePattern = NodeMessageProtocol.getClusterSubscriptionPattern(clusterId, nodeId);
                String clusterRelayPattern = NodeMessageProtocol.getClusterRelaySubscriptionPattern(clusterId);
                pubSubConnection.async().psubscribe(subscribePattern, clusterRelayPattern).whenComplete((res, ex) -> {
                    setLoggingGroup();
                    try {
                        if (ex != null) {
                            logger.error("Failed to re-subscribe patterns after reconnection for node '{}'", nodeId, ex);
                        } else {
                            logger.info("NodeMessageSubscriber re-subscribed to patterns after reconnection: {}, {}",
                                    subscribePattern, clusterRelayPattern);
                        }
                    } finally {
                        clearLoggingGroup();
                    }
                });
            } catch (Exception e) {
                setLoggingGroup();
                try {
                    logger.error("Failed to trigger re-subscription after reconnection for node '{}'", nodeId, e);
                } finally {
                    clearLoggingGroup();
                }
            }
        }
    }

    @Override
    public void onRedisDisconnected(RedisChannelHandler<?, ?> connection) {
        setLoggingGroup();
        try {
            logger.warn("NodeMessageSubscriber disconnected from Redis for node '{}'", nodeId);
        } finally {
            clearLoggingGroup();
        }
    }

    @Override
    public void onRedisExceptionCaught(RedisChannelHandler<?, ?> connection, @NonNull Throwable cause) {
        setLoggingGroup();
        try {
            logger.warn("NodeMessageSubscriber caught Redis exception for node '{}': {}", nodeId, cause.getMessage());
        } finally {
            clearLoggingGroup();
        }
    }

    /**
     * Stops the subscriber, removing listeners and closing the connection.
     */
    public void stop() {
        executorService.shutdown();
        channelQueues.clear();
        if (pubSubConnection != null) {
            try {
                pubSubConnection.removeListener((RedisPubSubListener<String, String>)this);
                pubSubConnection.removeListener((RedisConnectionStateListener)this);
                pubSubConnection.close();
            } catch (Exception e) {
                setLoggingGroup();
                try {
                    logger.warn("Error closing pub/sub connection for node '{}'", nodeId, e);
                } finally {
                    clearLoggingGroup();
                }
            } finally {
                pubSubConnection = null;
            }
        }
    }

    private void setLoggingGroup() {
        if (defaultLoggingGroup != null) {
            LoggingGroupHelper.set(defaultLoggingGroup);
        }
    }

    private void clearLoggingGroup() {
        if (defaultLoggingGroup != null) {
            LoggingGroupHelper.clear();
        }
    }

    private static class ChannelTaskQueue {

        private final Queue<String> queue = new ConcurrentLinkedQueue<>();

        private final AtomicBoolean running = new AtomicBoolean(false);

    }

}
