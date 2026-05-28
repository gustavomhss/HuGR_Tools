#!/usr/bin/env npx tsx
/**
 * AWS Cache (ElastiCache + Redshift) MCP Server — stdio transport.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-cache -- npx tsx /path/to/mcp-stdio.ts
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

import { cacheClusterHealthHandler } from "./src/tools/tl_cache_cluster_health/handler.js";
import { cacheParameterAuditHandler } from "./src/tools/tl_cache_parameter_audit/handler.js";
import { cacheSecurityReviewHandler } from "./src/tools/tl_cache_security_review/handler.js";
import { redshiftClusterStatusHandler } from "./src/tools/tl_redshift_cluster_status/handler.js";
import { redshiftSnapshotComplianceHandler } from "./src/tools/tl_redshift_snapshot_compliance/handler.js";
import { redshiftQueryPerformanceHandler } from "./src/tools/tl_redshift_query_performance/handler.js";

registerTool("tl_cache_cluster_health", cacheClusterHealthHandler);
registerTool("tl_cache_parameter_audit", cacheParameterAuditHandler);
registerTool("tl_cache_security_review", cacheSecurityReviewHandler);
registerTool("tl_redshift_cluster_status", redshiftClusterStatusHandler);
registerTool("tl_redshift_snapshot_compliance", redshiftSnapshotComplianceHandler);
registerTool("tl_redshift_query_performance", redshiftQueryPerformanceHandler);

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
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: error.message } }) + "\n",
    );
  }
});

process.stderr.write(`AWS Cache (ElastiCache + Redshift) MCP Server running (6 tools, stdio)\n`);
