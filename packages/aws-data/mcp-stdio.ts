#!/usr/bin/env npx tsx
/**
 * AWS Data/Analytics MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-data -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required. Your AWS access key ID.
 *   AWS_SECRET_ACCESS_KEY   — Required. Your AWS secret access key.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional. For temporary STS credentials.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 10 tool handlers
import { glueJobInventoryHandler } from "./src/tools/tl_glue_job_inventory/handler.js";
import { glueCrawlerStatusHandler } from "./src/tools/tl_glue_crawler_status/handler.js";
import { glueCatalogAuditHandler } from "./src/tools/tl_glue_catalog_audit/handler.js";
import { glueEtlFailureTriageHandler } from "./src/tools/tl_glue_etl_failure_triage/handler.js";
import { athenaWorkgroupUsageHandler } from "./src/tools/tl_athena_workgroup_usage/handler.js";
import { athenaQueryPerformanceHandler } from "./src/tools/tl_athena_query_performance/handler.js";
import { athenaDataCatalogHandler } from "./src/tools/tl_athena_data_catalog/handler.js";
import { emrClusterHealthHandler } from "./src/tools/tl_emr_cluster_health/handler.js";
import { emrStepFailureTriageHandler } from "./src/tools/tl_emr_step_failure_triage/handler.js";
import { emrInstanceFleetStatusHandler } from "./src/tools/tl_emr_instance_fleet_status/handler.js";

// Register all 10 tools
registerTool("tl_glue_job_inventory", glueJobInventoryHandler);
registerTool("tl_glue_crawler_status", glueCrawlerStatusHandler);
registerTool("tl_glue_catalog_audit", glueCatalogAuditHandler);
registerTool("tl_glue_etl_failure_triage", glueEtlFailureTriageHandler);
registerTool("tl_athena_workgroup_usage", athenaWorkgroupUsageHandler);
registerTool("tl_athena_query_performance", athenaQueryPerformanceHandler);
registerTool("tl_athena_data_catalog", athenaDataCatalogHandler);
registerTool("tl_emr_cluster_health", emrClusterHealthHandler);
registerTool("tl_emr_step_failure_triage", emrStepFailureTriageHandler);
registerTool("tl_emr_instance_fleet_status", emrInstanceFleetStatusHandler);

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

process.stderr.write(`AWS Data/Analytics MCP Server running (10 tools, stdio)\n`);
