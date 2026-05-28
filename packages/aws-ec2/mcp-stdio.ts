#!/usr/bin/env npx tsx
import * as readline from "node:readline";
import { registerTool, handleRequest } from "./src/server.js";

import { availabilityZoneMapHandler } from "./src/tools/tl_availability_zone_map/handler.js";
import { ebsVolumeHealthHandler } from "./src/tools/tl_ebs_volume_health/handler.js";
import { elasticIpInventoryHandler } from "./src/tools/tl_elastic_ip_inventory/handler.js";
import { imageCatalogHandler } from "./src/tools/tl_image_catalog/handler.js";
import { instanceHealthTriageHandler } from "./src/tools/tl_instance_health_triage/handler.js";
import { instanceInventoryHandler } from "./src/tools/tl_instance_inventory/handler.js";
import { instanceStatusCheckHandler } from "./src/tools/tl_instance_status_check/handler.js";
import { internetGatewayStatusHandler } from "./src/tools/tl_internet_gateway_status/handler.js";
import { keyPairInventoryHandler } from "./src/tools/tl_key_pair_inventory/handler.js";
import { natGatewayOverviewHandler } from "./src/tools/tl_nat_gateway_overview/handler.js";
import { networkInterfaceDiagnosisHandler } from "./src/tools/tl_network_interface_diagnosis/handler.js";
import { regionServiceMapHandler } from "./src/tools/tl_region_service_map/handler.js";
import { routeTableAnalysisHandler } from "./src/tools/tl_route_table_analysis/handler.js";
import { securityGroupAuditHandler } from "./src/tools/tl_security_group_audit/handler.js";
import { snapshotLifecycleAuditHandler } from "./src/tools/tl_snapshot_lifecycle_audit/handler.js";
import { subnetCapacityOverviewHandler } from "./src/tools/tl_subnet_capacity_overview/handler.js";
import { vpcTopologySnapshotHandler } from "./src/tools/tl_vpc_topology_snapshot/handler.js";

registerTool("tl_availability_zone_map", availabilityZoneMapHandler);
registerTool("tl_ebs_volume_health", ebsVolumeHealthHandler);
registerTool("tl_elastic_ip_inventory", elasticIpInventoryHandler);
registerTool("tl_image_catalog", imageCatalogHandler);
registerTool("tl_instance_health_triage", instanceHealthTriageHandler);
registerTool("tl_instance_inventory", instanceInventoryHandler);
registerTool("tl_instance_status_check", instanceStatusCheckHandler);
registerTool("tl_internet_gateway_status", internetGatewayStatusHandler);
registerTool("tl_key_pair_inventory", keyPairInventoryHandler);
registerTool("tl_nat_gateway_overview", natGatewayOverviewHandler);
registerTool("tl_network_interface_diagnosis", networkInterfaceDiagnosisHandler);
registerTool("tl_region_service_map", regionServiceMapHandler);
registerTool("tl_route_table_analysis", routeTableAnalysisHandler);
registerTool("tl_security_group_audit", securityGroupAuditHandler);
registerTool("tl_snapshot_lifecycle_audit", snapshotLifecycleAuditHandler);
registerTool("tl_subnet_capacity_overview", subnetCapacityOverviewHandler);
registerTool("tl_vpc_topology_snapshot", vpcTopologySnapshotHandler);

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
process.stderr.write("aws-ec2 MCP Server running (stdio)\n");
