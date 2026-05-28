#!/usr/bin/env npx tsx
/**
 * AWS Streaming MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-streaming -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required. Your AWS access key ID.
 *   AWS_SECRET_ACCESS_KEY   — Required. Your AWS secret access key.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional. For temporary STS credentials.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 8 tool handlers
import { kinesisStreamHealthHandler } from "./src/tools/tl_kinesis_stream_health/handler.js";
import { kinesisShardUtilizationHandler } from "./src/tools/tl_kinesis_shard_utilization/handler.js";
import { kinesisConsumerStatusHandler } from "./src/tools/tl_kinesis_consumer_status/handler.js";
import { mskClusterHealthHandler } from "./src/tools/tl_msk_cluster_health/handler.js";
import { mskBrokerStatusHandler } from "./src/tools/tl_msk_broker_status/handler.js";
import { mskTopicConfigHandler } from "./src/tools/tl_msk_topic_config/handler.js";
import { mqBrokerHealthHandler } from "./src/tools/tl_mq_broker_health/handler.js";
import { mqQueueDepthHandler } from "./src/tools/tl_mq_queue_depth/handler.js";

// Register all 8 tools
registerTool("tl_kinesis_stream_health", kinesisStreamHealthHandler);
registerTool("tl_kinesis_shard_utilization", kinesisShardUtilizationHandler);
registerTool("tl_kinesis_consumer_status", kinesisConsumerStatusHandler);
registerTool("tl_msk_cluster_health", mskClusterHealthHandler);
registerTool("tl_msk_broker_status", mskBrokerStatusHandler);
registerTool("tl_msk_topic_config", mskTopicConfigHandler);
registerTool("tl_mq_broker_health", mqBrokerHealthHandler);
registerTool("tl_mq_queue_depth", mqQueueDepthHandler);

// stdio MCP transport: read JSON-RPC from stdin, write to stdout
const rl = readline.createInterface({ input: process.stdin });

const env: Record<string, unknown> = {
  AWS_ACCESS_KEY_ID: process.env["AWS_ACCESS_KEY_ID"] ?? "",
  AWS_SECRET_ACCESS_KEY: process.env["AWS_SECRET_ACCESS_KEY"] ?? "",
  AWS_REGION: process.env["AWS_REGION"] ?? "us-east-1",
  AWS_SESSION_TOKEN: process.env["AWS_SESSION_TOKEN"] ?? "",
};

rl.on("line", async (line) => {
  if (!line.trim()) return;

  try {
    // Create a fake Request from the JSON-RPC line
    const request = new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: line,
    });

    const response = await handleRequest(request, env);
    const body = await response.text();

    process.stdout.write(body + "\n");
  } catch (err) {
    const error = err as Error;
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: error.message },
      }) + "\n",
    );
  }
});

process.stderr.write(`AWS Streaming MCP Server running (8 tools, stdio)\n`);
