#!/usr/bin/env npx tsx
import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

import { ecsCapacityAuditHandler } from "./src/tools/tl_ecs_capacity_audit/handler.js";
import { ecsClusterOverviewHandler } from "./src/tools/tl_ecs_cluster_overview/handler.js";
import { ecsServiceHealthHandler } from "./src/tools/tl_ecs_service_health/handler.js";
import { ecsTaskDefinitionInventoryHandler } from "./src/tools/tl_ecs_task_definition_inventory/handler.js";
import { ecsTaskFailureTriageHandler } from "./src/tools/tl_ecs_task_failure_triage/handler.js";
import { eksAddonInventoryHandler } from "./src/tools/tl_eks_addon_inventory/handler.js";
import { eksClusterStatusHandler } from "./src/tools/tl_eks_cluster_status/handler.js";
import { eksFargateProfilesHandler } from "./src/tools/tl_eks_fargate_profiles/handler.js";
import { eksNodegroupHealthHandler } from "./src/tools/tl_eks_nodegroup_health/handler.js";

registerTool("tl_ecs_capacity_audit", ecsCapacityAuditHandler);
registerTool("tl_ecs_cluster_overview", ecsClusterOverviewHandler);
registerTool("tl_ecs_service_health", ecsServiceHealthHandler);
registerTool("tl_ecs_task_definition_inventory", ecsTaskDefinitionInventoryHandler);
registerTool("tl_ecs_task_failure_triage", ecsTaskFailureTriageHandler);
registerTool("tl_eks_addon_inventory", eksAddonInventoryHandler);
registerTool("tl_eks_cluster_status", eksClusterStatusHandler);
registerTool("tl_eks_fargate_profiles", eksFargateProfilesHandler);
registerTool("tl_eks_nodegroup_health", eksNodegroupHealthHandler);

const rl = readline.createInterface({ input: process.stdin });
const env: Record<string, unknown> = {
  AWS_REGION: process.env["AWS_REGION"] ?? "us-east-1",
  AWS_ACCESS_KEY_ID: process.env["AWS_ACCESS_KEY_ID"] ?? "",
  AWS_SECRET_ACCESS_KEY: process.env["AWS_SECRET_ACCESS_KEY"] ?? "",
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
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32603, message: (err as Error).message } }) + "\n");
  }
});
process.stderr.write("aws-containers MCP Server running (stdio)\n");
