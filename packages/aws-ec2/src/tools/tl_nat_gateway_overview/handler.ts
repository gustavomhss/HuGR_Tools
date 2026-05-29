import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { NatGatewayOverviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeNatGatewaysCommand, type Filter } from "@aws-sdk/client-ec2";

export const natGatewayOverviewHandler = async (
  rawParams: NatGatewayOverviewParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const filter: Filter[] = [];
  if (params.vpc_id) {
    filter.push({ Name: "vpc-id", Values: [params.vpc_id] });
  }

  const response = await ctx.provider.ec2.send(new DescribeNatGatewaysCommand({
    Filter: filter.length > 0 ? filter : undefined,
    MaxResults: 100,
  }));

  const ngws = response.NatGateways ?? [];
  if (ngws.length === 0) {
    throw noDataError("NAT gateways", params.vpc_id ? `vpc=${params.vpc_id}` : "this account/region");
  }

  const stateCounts: Record<string, number> = {};
  for (const ngw of ngws) {
    const s = ngw.State ?? "unknown";
    stateCounts[s] = (stateCounts[s] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## NAT Gateways (${ngws.length})`);
  sections.push("");
  sections.push("State Distribution:");
  for (const [s, count] of Object.entries(stateCounts)) {
    sections.push(`  ${s}: ${count}`);
  }
  sections.push("");

  const headers = ["NAT_ID", "Name", "State", "Type", "VPC", "Subnet", "PublicIP", "Created"];
  const rows = ngws.map(ngw => {
    const name = ngw.Tags?.find(t => t.Key === "Name")?.Value ?? "-";
    const publicIp = ngw.NatGatewayAddresses?.[0]?.PublicIp ?? "-";
    return {
      NAT_ID: sanitizeForOutput(ngw.NatGatewayId ?? ""),
      Name: sanitizeForOutput(name),
      State: sanitizeForOutput(ngw.State ?? ""),
      Type: sanitizeForOutput(ngw.ConnectivityType ?? ""),
      VPC: sanitizeForOutput(ngw.VpcId ?? ""),
      Subnet: sanitizeForOutput(ngw.SubnetId ?? ""),
      PublicIP: sanitizeForOutput(publicIp),
      Created: sanitizeForOutput(ngw.CreateTime?.toISOString().slice(0, 10) ?? ""),
    };
  });
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, ngws.length, ngws.length, 0);

  const failed = ngws.filter(n => n.State === "failed").length;
  const hints: string[] = [
    "Use tl_route_table_analysis to verify routes point to these NAT gateways",
    "Use tl_elastic_ip_inventory to check EIPs used by NAT gateways",
    `NAT gateways cost ~$0.045/hr + data processing charges`,
    ...(failed > 0 ? [`CRITICAL: ${failed} NAT gateway(s) in failed state`] : []),
  ];

  return { content: trimmed, hints };
};
