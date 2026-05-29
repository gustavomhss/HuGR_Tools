import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { RouteTableAnalysisParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeRouteTablesCommand, type Filter } from "@aws-sdk/client-ec2";

export const routeTableAnalysisHandler = async (
  rawParams: RouteTableAnalysisParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const filters: Filter[] = [];
  if (params.vpc_id) {
    filters.push({ Name: "vpc-id", Values: [params.vpc_id] });
  }

  const response = await ctx.provider.ec2.send(new DescribeRouteTablesCommand({
    Filters: filters.length > 0 ? filters : undefined,
  }));

  const routeTables = response.RouteTables ?? [];
  if (routeTables.length === 0) {
    throw noDataError("route tables", params.vpc_id ? `vpc=${params.vpc_id}` : "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## Route Table Analysis (${routeTables.length})`);
  sections.push("");

  for (const rt of routeTables) {
    const rtId = rt.RouteTableId ?? "";
    const name = rt.Tags?.find(t => t.Key === "Name")?.Value ?? rtId;
    const isMain = rt.Associations?.some(a => a.Main) ?? false;
    const subnetAssocs = rt.Associations?.filter(a => a.SubnetId) ?? [];
    const routes = rt.Routes ?? [];

    sections.push(`### ${sanitizeForOutput(name)}${isMain ? " (main)" : ""}`);
    sections.push(`ID: ${sanitizeForOutput(rtId)} | VPC: ${sanitizeForOutput(rt.VpcId ?? "")}`);
    sections.push(`Associated subnets: ${subnetAssocs.length}`);
    for (const assoc of subnetAssocs) {
      sections.push(`  ${sanitizeForOutput(assoc.SubnetId ?? "")}`);
    }

    sections.push("Routes:");
    for (const route of routes) {
      const dest = sanitizeForOutput(route.DestinationCidrBlock ?? route.DestinationPrefixListId ?? "");
      const state = sanitizeForOutput(route.State ?? "");
      let target = "local";
      if (route.GatewayId && route.GatewayId !== "local") target = `IGW ${sanitizeForOutput(route.GatewayId)}`;
      else if (route.NatGatewayId) target = `NAT ${sanitizeForOutput(route.NatGatewayId)}`;
      else if (route.TransitGatewayId) target = `TGW ${sanitizeForOutput(route.TransitGatewayId)}`;
      else if (route.VpcPeeringConnectionId) target = `Peering ${sanitizeForOutput(route.VpcPeeringConnectionId)}`;
      else if (route.NetworkInterfaceId) target = `ENI ${sanitizeForOutput(route.NetworkInterfaceId)}`;
      else if (route.InstanceId) target = `Instance ${sanitizeForOutput(route.InstanceId)}`;

      const stateIcon = state === "active" ? "" : ` [${state}]`;
      sections.push(`  ${dest} -> ${target}${stateIcon}`);
    }
    sections.push("");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, routeTables.length, routeTables.length, 0);

  const hints: string[] = [
    "Use tl_vpc_topology_snapshot for full VPC topology including subnets and gateways",
    "Use tl_internet_gateway_status to check IGW health",
    "Use tl_nat_gateway_overview for NAT gateway details",
  ];

  return { content: trimmed, hints };
};
