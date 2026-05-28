#!/usr/bin/env npx tsx
/**
 * AWS Lambda MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-lambda -- npx tsx /path/to/mcp-stdio.ts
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
import { accountLimitsCheckHandler } from "./src/tools/tl_account_limits_check/handler.js";
import { aliasTrafficAnalyzerHandler } from "./src/tools/tl_alias_traffic_analyzer/handler.js";
import { asyncInvocationConfigHandler } from "./src/tools/tl_async_invocation_config/handler.js";
import { codeSigningComplianceHandler } from "./src/tools/tl_code_signing_compliance/handler.js";
import { concurrencyCapacityPlannerHandler } from "./src/tools/tl_concurrency_capacity_planner/handler.js";
import { eventSourceTriageHandler } from "./src/tools/tl_event_source_triage/handler.js";
import { functionConfigInspectorHandler } from "./src/tools/tl_function_config_inspector/handler.js";
import { functionHealthSnapshotHandler } from "./src/tools/tl_function_health_snapshot/handler.js";
import { functionListOverviewHandler } from "./src/tools/tl_function_list_overview/handler.js";
import { functionPolicyAnalyzerHandler } from "./src/tools/tl_function_policy_analyzer/handler.js";
import { functionUrlExposureHandler } from "./src/tools/tl_function_url_exposure/handler.js";
import { lambdaColdStartDiagnosisHandler } from "./src/tools/tl_lambda_cold_start_diagnosis/handler.js";
import { lambdaSecurityPostureHandler } from "./src/tools/tl_lambda_security_posture/handler.js";
import { layerDependencyAuditHandler } from "./src/tools/tl_layer_dependency_audit/handler.js";
import { layerVersionInventoryHandler } from "./src/tools/tl_layer_version_inventory/handler.js";

// Register all 15 tools
registerTool("tl_account_limits_check", accountLimitsCheckHandler);
registerTool("tl_alias_traffic_analyzer", aliasTrafficAnalyzerHandler);
registerTool("tl_async_invocation_config", asyncInvocationConfigHandler);
registerTool("tl_code_signing_compliance", codeSigningComplianceHandler);
registerTool("tl_concurrency_capacity_planner", concurrencyCapacityPlannerHandler);
registerTool("tl_event_source_triage", eventSourceTriageHandler);
registerTool("tl_function_config_inspector", functionConfigInspectorHandler);
registerTool("tl_function_health_snapshot", functionHealthSnapshotHandler);
registerTool("tl_function_list_overview", functionListOverviewHandler);
registerTool("tl_function_policy_analyzer", functionPolicyAnalyzerHandler);
registerTool("tl_function_url_exposure", functionUrlExposureHandler);
registerTool("tl_lambda_cold_start_diagnosis", lambdaColdStartDiagnosisHandler);
registerTool("tl_lambda_security_posture", lambdaSecurityPostureHandler);
registerTool("tl_layer_dependency_audit", layerDependencyAuditHandler);
registerTool("tl_layer_version_inventory", layerVersionInventoryHandler);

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

process.stderr.write(`AWS Lambda MCP Server running (15 tools, stdio)\n`);
