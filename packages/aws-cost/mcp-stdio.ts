#!/usr/bin/env npx tsx
/**
 * AWS Cost MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-cost -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required.
 *   AWS_SECRET_ACCESS_KEY   — Required.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

import { monthlyCostBreakdownHandler } from "./src/tools/tl_monthly_cost_breakdown/handler.js";
import { costAnomalyDetectionHandler } from "./src/tools/tl_cost_anomaly_detection/handler.js";
import { reservedInstanceUtilizationHandler } from "./src/tools/tl_reserved_instance_utilization/handler.js";
import { savingsPlanCoverageHandler } from "./src/tools/tl_savings_plan_coverage/handler.js";
import { costForecastHandler } from "./src/tools/tl_cost_forecast/handler.js";
import { serviceCostTrendHandler } from "./src/tools/tl_service_cost_trend/handler.js";
import { tagCostAllocationHandler } from "./src/tools/tl_tag_cost_allocation/handler.js";
import { accountStructureOverviewHandler } from "./src/tools/tl_account_structure_overview/handler.js";
import { ouHierarchyMapHandler } from "./src/tools/tl_ou_hierarchy_map/handler.js";
import { scpPolicyAuditHandler } from "./src/tools/tl_scp_policy_audit/handler.js";
import { accountComplianceCheckHandler } from "./src/tools/tl_account_compliance_check/handler.js";

registerTool("tl_monthly_cost_breakdown", monthlyCostBreakdownHandler);
registerTool("tl_cost_anomaly_detection", costAnomalyDetectionHandler);
registerTool("tl_reserved_instance_utilization", reservedInstanceUtilizationHandler);
registerTool("tl_savings_plan_coverage", savingsPlanCoverageHandler);
registerTool("tl_cost_forecast", costForecastHandler);
registerTool("tl_service_cost_trend", serviceCostTrendHandler);
registerTool("tl_tag_cost_allocation", tagCostAllocationHandler);
registerTool("tl_account_structure_overview", accountStructureOverviewHandler);
registerTool("tl_ou_hierarchy_map", ouHierarchyMapHandler);
registerTool("tl_scp_policy_audit", scpPolicyAuditHandler);
registerTool("tl_account_compliance_check", accountComplianceCheckHandler);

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

process.stderr.write(`AWS Cost MCP Server running (11 tools, stdio)\n`);
