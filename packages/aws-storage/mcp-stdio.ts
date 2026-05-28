#!/usr/bin/env npx tsx
/**
 * AWS Storage (EFS) MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-storage -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required. Your AWS access key ID.
 *   AWS_SECRET_ACCESS_KEY   — Required. Your AWS secret access key.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional. For temporary STS credentials.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 7 tool handlers
import { filesystemInventoryHandler } from "./src/tools/tl_filesystem_inventory/handler.js";
import { mountTargetHealthHandler } from "./src/tools/tl_mount_target_health/handler.js";
import { filesystemThroughputModeHandler } from "./src/tools/tl_filesystem_throughput_mode/handler.js";
import { accessPointAuditHandler } from "./src/tools/tl_access_point_audit/handler.js";
import { replicationStatusHandler } from "./src/tools/tl_replication_status/handler.js";
import { filesystemLifecyclePolicyHandler } from "./src/tools/tl_filesystem_lifecycle_policy/handler.js";
import { filesystemBackupComplianceHandler } from "./src/tools/tl_filesystem_backup_compliance/handler.js";

// Register all 7 tools
registerTool("tl_filesystem_inventory", filesystemInventoryHandler);
registerTool("tl_mount_target_health", mountTargetHealthHandler);
registerTool("tl_filesystem_throughput_mode", filesystemThroughputModeHandler);
registerTool("tl_access_point_audit", accessPointAuditHandler);
registerTool("tl_replication_status", replicationStatusHandler);
registerTool("tl_filesystem_lifecycle_policy", filesystemLifecyclePolicyHandler);
registerTool("tl_filesystem_backup_compliance", filesystemBackupComplianceHandler);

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

process.stderr.write(`AWS Storage (EFS) MCP Server running (7 tools, stdio)\n`);
