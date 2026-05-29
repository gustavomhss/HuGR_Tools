import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { NatGatewayOverviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeNatGatewaysCommand, type Filter, type NatGateway } from "@aws-sdk/client-ec2";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const natGatewayOverviewHandler = async (
  rawParams: NatGatewayOverviewParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const filter: Filter[] = [];
  if (params.vpc_id) {
    filter.push({ Name: "vpc-id", Values: [params.vpc_id] });
  }

  const ngws: NatGateway[] = [];
  let nextToken: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.ec2.send(new DescribeNatGatewaysCommand({
      Filter: filter.length > 0 ? filter : undefined,
      MaxResults: 100,
      NextToken: nextToken,
    }));
    ngws.push(...(resp.NatGateways ?? []));
    nextToken = resp.NextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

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
  const baseHints: string[] = [
    "Use tl_route_table_analysis to verify routes point to these NAT gateways",
    "Use tl_elastic_ip_inventory to check EIPs used by NAT gateways",
    `NAT gateways cost ~$0.045/hr + data processing charges`,
    ...(failed > 0 ? [`CRITICAL: ${failed} NAT gateway(s) in failed state`] : []),
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${ngws.length} gateways processed. Pass cursor="${nextToken}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true, nextCursor: nextToken } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
