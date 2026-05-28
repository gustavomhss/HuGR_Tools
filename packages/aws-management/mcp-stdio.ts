#!/usr/bin/env npx tsx
/**
 * AWS Management MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-management -- npx tsx /path/to/mcp-stdio.ts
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
import { stackInventoryHandler } from "./src/tools/tl_stack_inventory/handler.js";
import { stackDriftDetectionHandler } from "./src/tools/tl_stack_drift_detection/handler.js";
import { stackResourceAuditHandler } from "./src/tools/tl_stack_resource_audit/handler.js";
import { stackFailureTriageHandler } from "./src/tools/tl_stack_failure_triage/handler.js";
import { changesetReviewHandler } from "./src/tools/tl_changeset_review/handler.js";
import { serviceCatalogPortfolioHandler } from "./src/tools/tl_service_catalog_portfolio/handler.js";
import { trustedAdvisorChecksHandler } from "./src/tools/tl_trusted_advisor_checks/handler.js";
import { trustedAdvisorRecommendationsHandler } from "./src/tools/tl_trusted_advisor_recommendations/handler.js";

// Register all 8 tools
registerTool("tl_stack_inventory", stackInventoryHandler);
registerTool("tl_stack_drift_detection", stackDriftDetectionHandler);
registerTool("tl_stack_resource_audit", stackResourceAuditHandler);
registerTool("tl_stack_failure_triage", stackFailureTriageHandler);
registerTool("tl_changeset_review", changesetReviewHandler);
registerTool("tl_service_catalog_portfolio", serviceCatalogPortfolioHandler);
registerTool("tl_trusted_advisor_checks", trustedAdvisorChecksHandler);
registerTool("tl_trusted_advisor_recommendations", trustedAdvisorRecommendationsHandler);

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

process.stderr.write(`AWS Management MCP Server running (8 tools, stdio)\n`);
