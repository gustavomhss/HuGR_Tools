#!/usr/bin/env npx tsx
/**
 * AWS Backup (Backup + Glacier + FSx) MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-backup -- npx tsx /path/to/mcp-stdio.ts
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
import { backupVaultInventoryHandler } from "./src/tools/tl_backup_vault_inventory/handler.js";
import { backupPlanComplianceHandler } from "./src/tools/tl_backup_plan_compliance/handler.js";
import { backupJobStatusHandler } from "./src/tools/tl_backup_job_status/handler.js";
import { recoveryPointAuditHandler } from "./src/tools/tl_recovery_point_audit/handler.js";
import { glacierVaultInventoryHandler } from "./src/tools/tl_glacier_vault_inventory/handler.js";
import { fsxFilesystemHealthHandler } from "./src/tools/tl_fsx_filesystem_health/handler.js";

// Register all 6 tools
registerTool("tl_backup_vault_inventory", backupVaultInventoryHandler);
registerTool("tl_backup_plan_compliance", backupPlanComplianceHandler);
registerTool("tl_backup_job_status", backupJobStatusHandler);
registerTool("tl_recovery_point_audit", recoveryPointAuditHandler);
registerTool("tl_glacier_vault_inventory", glacierVaultInventoryHandler);
registerTool("tl_fsx_filesystem_health", fsxFilesystemHealthHandler);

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

process.stderr.write(`AWS Backup (Backup + Glacier + FSx) MCP Server running (6 tools, stdio)\n`);
