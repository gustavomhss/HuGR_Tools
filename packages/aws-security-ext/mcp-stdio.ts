#!/usr/bin/env npx tsx
/**
 * AWS Security Extended MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-security-ext -- npx tsx /path/to/mcp-stdio.ts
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
import { macieFindingSummaryHandler } from "./src/tools/tl_macie_finding_summary/handler.js";
import { macieSensitiveDataScanHandler } from "./src/tools/tl_macie_sensitive_data_scan/handler.js";
import { macieBucketInventoryHandler } from "./src/tools/tl_macie_bucket_inventory/handler.js";
import { detectiveGraphInvestigationHandler } from "./src/tools/tl_detective_graph_investigation/handler.js";
import { detectiveFindingGroupsHandler } from "./src/tools/tl_detective_finding_groups/handler.js";
import { ssoPermissionSetAuditHandler } from "./src/tools/tl_sso_permission_set_audit/handler.js";
import { ssoAccountAssignmentReviewHandler } from "./src/tools/tl_sso_account_assignment_review/handler.js";
import { firewallManagerPolicyAuditHandler } from "./src/tools/tl_firewall_manager_policy_audit/handler.js";

// Register all 8 tools
registerTool("tl_macie_finding_summary", macieFindingSummaryHandler);
registerTool("tl_macie_sensitive_data_scan", macieSensitiveDataScanHandler);
registerTool("tl_macie_bucket_inventory", macieBucketInventoryHandler);
registerTool("tl_detective_graph_investigation", detectiveGraphInvestigationHandler);
registerTool("tl_detective_finding_groups", detectiveFindingGroupsHandler);
registerTool("tl_sso_permission_set_audit", ssoPermissionSetAuditHandler);
registerTool("tl_sso_account_assignment_review", ssoAccountAssignmentReviewHandler);
registerTool("tl_firewall_manager_policy_audit", firewallManagerPolicyAuditHandler);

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

process.stderr.write(`AWS Security Extended MCP Server running (8 tools, stdio)\n`);
