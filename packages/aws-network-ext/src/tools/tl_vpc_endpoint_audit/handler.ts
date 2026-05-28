import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsNetworkExtProvider } from "../../adapter/client.js";
import type { VpcEndpointAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeVpcEndpointsCommand } from "@aws-sdk/client-ec2";

export const vpcEndpointAuditHandler = async (
  params: VpcEndpointAuditParams,
  ctx: ToolContext<AwsNetworkExtProvider>,
): Promise<ToolResult> => {
  const filters: Array<{ Name: string; Values: string[] }> = [];
  if (params.vpc_id) filters.push({ Name: "vpc-id", Values: [params.vpc_id] });
  if (params.service_name) filters.push({ Name: "service-name", Values: [params.service_name] });

  const input = filters.length > 0 ? { Filters: filters } : {};
  const resp = await ctx.provider.ec2.send(new DescribeVpcEndpointsCommand(input));
  const endpoints = resp.VpcEndpoints ?? [];
  if (endpoints.length === 0) throw noDataError("VPC endpoints", "this account/region");

  const sections: string[] = [];
  sections.push(`## VPC Endpoint Audit (${endpoints.length} endpoints)`);

  // Classify endpoints
  let gatewayCount = 0;
  let interfaceCount = 0;
  for (const ep of endpoints) {
    if (ep.VpcEndpointType === "Gateway") gatewayCount++;
    else interfaceCount++;
  }
  sections.push(`Gateway: ${gatewayCount} | Interface: ${interfaceCount}`);
  sections.push("");

  for (const ep of endpoints) {
    const id = sanitizeForOutput(ep.VpcEndpointId ?? "unknown");
    const vpcId = sanitizeForOutput(ep.VpcId ?? "unknown");
    const service = sanitizeForOutput(ep.ServiceName ?? "unknown");
    const state = sanitizeForOutput(ep.State ?? "unknown");
    const epType = sanitizeForOutput(ep.VpcEndpointType ?? "unknown");
    const privateDns = ep.PrivateDnsEnabled ? "enabled" : "disabled";

    sections.push(`### ${id} (${epType})`);
    sections.push(`VPC: ${vpcId} | Service: ${service}`);
    sections.push(`State: ${state} | Private DNS: ${privateDns}`);

    // Policy presence check
    const hasPolicy = ep.PolicyDocument && ep.PolicyDocument !== "";
    const policyStatus = hasPolicy ? "custom policy attached" : "default (full access)";
    sections.push(`Policy: ${policyStatus}`);

    // Route tables (for Gateway endpoints)
    const routeTables = ep.RouteTableIds ?? [];
    if (routeTables.length > 0) {
      sections.push(`Route Tables: ${routeTables.map(r => sanitizeForOutput(r)).join(", ")}`);
    }

    // Subnets (for Interface endpoints)
    const subnets = ep.SubnetIds ?? [];
    if (subnets.length > 0) {
      sections.push(`Subnets: ${subnets.map(s => sanitizeForOutput(s)).join(", ")}`);
    }

    // Security groups (for Interface endpoints)
    const sgs = ep.Groups ?? [];
    if (sgs.length > 0) {
      const sgList = sgs.map(sg => sanitizeForOutput(sg.GroupId ?? "")).join(", ");
      sections.push(`Security Groups: ${sgList}`);
    }

    sections.push("");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, endpoints.length, endpoints.length, 0);
  const hints = ["Use tl_transit_gateway_topology to see how VPCs connect to Transit Gateways"];
  return { content: trimmed, hints, pagination };
};
