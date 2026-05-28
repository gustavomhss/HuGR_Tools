#!/usr/bin/env npx tsx
/**
 * AWS DevOps MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add aws-devops -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   AWS_ACCESS_KEY_ID       — Required. Your AWS access key ID.
 *   AWS_SECRET_ACCESS_KEY   — Required. Your AWS secret access key.
 *   AWS_REGION              — Optional. Defaults to us-east-1.
 *   AWS_SESSION_TOKEN       — Optional. For temporary STS credentials.
 */

import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

// Import all 18 tool handlers
// NOTE: Tool handlers are not yet implemented. Uncomment as they are built.
// import { asgLaunchConfigAuditHandler } from "./src/tools/tl_asg_launch_config_audit/handler.js";
// import { autoscalingCapacityReviewHandler } from "./src/tools/tl_autoscaling_capacity_review/handler.js";
// import { buildEnvironmentAuditHandler } from "./src/tools/tl_build_environment_audit/handler.js";
// import { buildFailureTriageHandler } from "./src/tools/tl_build_failure_triage/handler.js";
// import { buildProjectInventoryHandler } from "./src/tools/tl_build_project_inventory/handler.js";
// import { containerImageScanHandler } from "./src/tools/tl_container_image_scan/handler.js";
// import { deploymentReadinessHandler } from "./src/tools/tl_deployment_readiness/handler.js";
// import { distributedTraceAnalysisHandler } from "./src/tools/tl_distributed_trace_analysis/handler.js";
// import { ecrLifecycleAuditHandler } from "./src/tools/tl_ecr_lifecycle_audit/handler.js";
// import { ecrRepositoryOverviewHandler } from "./src/tools/tl_ecr_repository_overview/handler.js";
// import { pipelineExecutionHistoryHandler } from "./src/tools/tl_pipeline_execution_history/handler.js";
// import { pipelineHealthDashboardHandler } from "./src/tools/tl_pipeline_health_dashboard/handler.js";
// import { pipelineStageAnalysisHandler } from "./src/tools/tl_pipeline_stage_analysis/handler.js";
// import { scalingPolicyAnalyzerHandler } from "./src/tools/tl_scaling_policy_analyzer/handler.js";
// import { ssmFleetComplianceHandler } from "./src/tools/tl_ssm_fleet_compliance/handler.js";
// import { ssmMaintenanceWindowsHandler } from "./src/tools/tl_ssm_maintenance_windows/handler.js";
// import { ssmParameterExplorerHandler } from "./src/tools/tl_ssm_parameter_explorer/handler.js";
// import { xrayInsightSummaryHandler } from "./src/tools/tl_xray_insight_summary/handler.js";

// Register all 18 tools (uncomment as handlers are implemented)
// registerTool("tl_asg_launch_config_audit", asgLaunchConfigAuditHandler);
// registerTool("tl_autoscaling_capacity_review", autoscalingCapacityReviewHandler);
// registerTool("tl_build_environment_audit", buildEnvironmentAuditHandler);
// registerTool("tl_build_failure_triage", buildFailureTriageHandler);
// registerTool("tl_build_project_inventory", buildProjectInventoryHandler);
// registerTool("tl_container_image_scan", containerImageScanHandler);
// registerTool("tl_deployment_readiness", deploymentReadinessHandler);
// registerTool("tl_distributed_trace_analysis", distributedTraceAnalysisHandler);
// registerTool("tl_ecr_lifecycle_audit", ecrLifecycleAuditHandler);
// registerTool("tl_ecr_repository_overview", ecrRepositoryOverviewHandler);
// registerTool("tl_pipeline_execution_history", pipelineExecutionHistoryHandler);
// registerTool("tl_pipeline_health_dashboard", pipelineHealthDashboardHandler);
// registerTool("tl_pipeline_stage_analysis", pipelineStageAnalysisHandler);
// registerTool("tl_scaling_policy_analyzer", scalingPolicyAnalyzerHandler);
// registerTool("tl_ssm_fleet_compliance", ssmFleetComplianceHandler);
// registerTool("tl_ssm_maintenance_windows", ssmMaintenanceWindowsHandler);
// registerTool("tl_ssm_parameter_explorer", ssmParameterExplorerHandler);
// registerTool("tl_xray_insight_summary", xrayInsightSummaryHandler);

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

process.stderr.write(`AWS DevOps MCP Server running (18 tools, stdio)\n`);
