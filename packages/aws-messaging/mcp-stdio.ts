#!/usr/bin/env npx tsx
/**
 * AWS Messaging MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-messaging -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required. Your AWS access key ID.
 *   AWS_SECRET_ACCESS_KEY   — Required. Your AWS secret access key.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional. For temporary STS credentials.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 15 tool handlers
// NOTE: Tool handlers are not yet implemented. Uncomment as they are built.
// import { crossServiceDeadLetterHandler } from "./src/tools/tl_cross_service_dead_letter/handler.js";
// import { dlqOverflowAlertHandler } from "./src/tools/tl_dlq_overflow_alert/handler.js";
// import { eventRuleCoverageHandler } from "./src/tools/tl_event_rule_coverage/handler.js";
// import { eventbridgeBusOverviewHandler } from "./src/tools/tl_eventbridge_bus_overview/handler.js";
// import { eventbridgeReplayStatusHandler } from "./src/tools/tl_eventbridge_replay_status/handler.js";
// import { messageDeliveryHealthHandler } from "./src/tools/tl_message_delivery_health/handler.js";
// import { queueDepthMonitorHandler } from "./src/tools/tl_queue_depth_monitor/handler.js";
// import { sfnExecutionTimelineHandler } from "./src/tools/tl_sfn_execution_timeline/handler.js";
// import { sfnStateMachineInventoryHandler } from "./src/tools/tl_sfn_state_machine_inventory/handler.js";
// import { snsDeliveryStatusHandler } from "./src/tools/tl_sns_delivery_status/handler.js";
// import { snsTopicInventoryHandler } from "./src/tools/tl_sns_topic_inventory/handler.js";
// import { sqsConsumerHealthHandler } from "./src/tools/tl_sqs_consumer_health/handler.js";
// import { sqsQueueInventoryHandler } from "./src/tools/tl_sqs_queue_inventory/handler.js";
// import { topicSubscriptionAuditHandler } from "./src/tools/tl_topic_subscription_audit/handler.js";
// import { workflowExecutionTriageHandler } from "./src/tools/tl_workflow_execution_triage/handler.js";

// Register all 15 tools (uncomment as handlers are implemented)
// registerTool("tl_cross_service_dead_letter", crossServiceDeadLetterHandler);
// registerTool("tl_dlq_overflow_alert", dlqOverflowAlertHandler);
// registerTool("tl_event_rule_coverage", eventRuleCoverageHandler);
// registerTool("tl_eventbridge_bus_overview", eventbridgeBusOverviewHandler);
// registerTool("tl_eventbridge_replay_status", eventbridgeReplayStatusHandler);
// registerTool("tl_message_delivery_health", messageDeliveryHealthHandler);
// registerTool("tl_queue_depth_monitor", queueDepthMonitorHandler);
// registerTool("tl_sfn_execution_timeline", sfnExecutionTimelineHandler);
// registerTool("tl_sfn_state_machine_inventory", sfnStateMachineInventoryHandler);
// registerTool("tl_sns_delivery_status", snsDeliveryStatusHandler);
// registerTool("tl_sns_topic_inventory", snsTopicInventoryHandler);
// registerTool("tl_sqs_consumer_health", sqsConsumerHealthHandler);
// registerTool("tl_sqs_queue_inventory", sqsQueueInventoryHandler);
// registerTool("tl_topic_subscription_audit", topicSubscriptionAuditHandler);
// registerTool("tl_workflow_execution_triage", workflowExecutionTriageHandler);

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

process.stderr.write(`AWS Messaging MCP Server running (15 tools, stdio)\n`);
