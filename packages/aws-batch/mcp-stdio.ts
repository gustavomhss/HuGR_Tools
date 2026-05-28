#!/usr/bin/env npx tsx
/**
 * AWS Batch MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-batch -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required. Your AWS access key ID.
 *   AWS_SECRET_ACCESS_KEY   — Required. Your AWS secret access key.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional. For temporary STS credentials.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 6 tool handlers
import { computeEnvironmentStatusHandler } from "./src/tools/tl_compute_environment_status/handler.js";
import { jobQueueHealthHandler } from "./src/tools/tl_job_queue_health/handler.js";
import { jobDefinitionInventoryHandler } from "./src/tools/tl_job_definition_inventory/handler.js";
import { failedJobTriageHandler } from "./src/tools/tl_failed_job_triage/handler.js";
import { schedulingPolicyAuditHandler } from "./src/tools/tl_scheduling_policy_audit/handler.js";
import { batchCapacityReviewHandler } from "./src/tools/tl_batch_capacity_review/handler.js";

// Register all 6 tools
registerTool("tl_compute_environment_status", computeEnvironmentStatusHandler);
registerTool("tl_job_queue_health", jobQueueHealthHandler);
registerTool("tl_job_definition_inventory", jobDefinitionInventoryHandler);
registerTool("tl_failed_job_triage", failedJobTriageHandler);
registerTool("tl_scheduling_policy_audit", schedulingPolicyAuditHandler);
registerTool("tl_batch_capacity_review", batchCapacityReviewHandler);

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

process.stderr.write(`AWS Batch MCP Server running (6 tools, stdio)\n`);
