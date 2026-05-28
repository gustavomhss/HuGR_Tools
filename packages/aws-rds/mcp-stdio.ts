#!/usr/bin/env npx tsx
import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

import { dbBackupComplianceHandler } from "./src/tools/tl_db_backup_compliance/handler.js";
import { dbClusterTopologyHandler } from "./src/tools/tl_db_cluster_topology/handler.js";
import { dbCostOptimizerHandler } from "./src/tools/tl_db_cost_optimizer/handler.js";
import { dbEventLogHandler } from "./src/tools/tl_db_event_log/handler.js";
import { dbInstanceHealthHandler } from "./src/tools/tl_db_instance_health/handler.js";
import { dbInstanceListHandler } from "./src/tools/tl_db_instance_list/handler.js";
import { dbLogFilesHandler } from "./src/tools/tl_db_log_files/handler.js";
import { dbMaintenanceForecastHandler } from "./src/tools/tl_db_maintenance_forecast/handler.js";
import { dbParameterGroupsHandler } from "./src/tools/tl_db_parameter_groups/handler.js";
import { dbSecurityAuditHandler } from "./src/tools/tl_db_security_audit/handler.js";
import { dbSnapshotInventoryHandler } from "./src/tools/tl_db_snapshot_inventory/handler.js";
import { dbSubnetGroupsHandler } from "./src/tools/tl_db_subnet_groups/handler.js";

registerTool("tl_db_backup_compliance", dbBackupComplianceHandler);
registerTool("tl_db_cluster_topology", dbClusterTopologyHandler);
registerTool("tl_db_cost_optimizer", dbCostOptimizerHandler);
registerTool("tl_db_event_log", dbEventLogHandler);
registerTool("tl_db_instance_health", dbInstanceHealthHandler);
registerTool("tl_db_instance_list", dbInstanceListHandler);
registerTool("tl_db_log_files", dbLogFilesHandler);
registerTool("tl_db_maintenance_forecast", dbMaintenanceForecastHandler);
registerTool("tl_db_parameter_groups", dbParameterGroupsHandler);
registerTool("tl_db_security_audit", dbSecurityAuditHandler);
registerTool("tl_db_snapshot_inventory", dbSnapshotInventoryHandler);
registerTool("tl_db_subnet_groups", dbSubnetGroupsHandler);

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
process.stderr.write("aws-rds MCP Server running (stdio)\n");
