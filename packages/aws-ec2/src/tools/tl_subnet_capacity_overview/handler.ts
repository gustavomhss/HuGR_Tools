import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { SubnetCapacityOverviewParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeSubnetsCommand, type Filter, type Subnet } from "@aws-sdk/client-ec2";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const subnetCapacityOverviewHandler = async (
  rawParams: SubnetCapacityOverviewParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const filters: Filter[] = [];
  if (params.vpc_id) {
    filters.push({ Name: "vpc-id", Values: [params.vpc_id] });
  }

  const subnets: Subnet[] = [];
  let nextToken: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.ec2.send(new DescribeSubnetsCommand({
      Filters: filters.length > 0 ? filters : undefined,
      MaxResults: 100,
      NextToken: nextToken,
    }));
    subnets.push(...(resp.Subnets ?? []));
    nextToken = resp.NextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

  if (subnets.length === 0) {
    throw noDataError("subnets", params.vpc_id ? `vpc=${params.vpc_id}` : "this account/region");
  }

  // Group by AZ
  const azCounts: Record<string, number> = {};
  let lowCapacity = 0;
  let publicCount = 0;

  for (const sub of subnets) {
    const az = sub.AvailabilityZone ?? "unknown";
    azCounts[az] = (azCounts[az] ?? 0) + 1;
    if ((sub.AvailableIpAddressCount ?? 0) < 10) lowCapacity++;
    if (sub.MapPublicIpOnLaunch) publicCount++;
  }

  const sections: string[] = [];
  sections.push(`## Subnet Capacity Overview (${subnets.length} subnets)`);
  sections.push(`Public: ${publicCount} | Private: ${subnets.length - publicCount} | Low capacity (<10 IPs): ${lowCapacity}`);
  sections.push("");

  sections.push("AZ Distribution:");
  for (const [az, count] of Object.entries(azCounts).sort()) {
    sections.push(`  ${az}: ${count}`);
  }
  sections.push("");

  const maxResults = getMaxResults("concise");
  const sorted = [...subnets].sort((a, b) => (a.AvailableIpAddressCount ?? 0) - (b.AvailableIpAddressCount ?? 0));
  const shown = sorted.slice(0, maxResults);

  const headers = ["SubnetID", "Name", "CIDR", "AZ", "AvailIPs", "Public", "VPC"];
  const rows = shown.map(sub => {
    const name = sub.Tags?.find(t => t.Key === "Name")?.Value ?? "-";
    return {
      SubnetID: sanitizeForOutput(sub.SubnetId ?? ""),
      Name: sanitizeForOutput(name),
      CIDR: sanitizeForOutput(sub.CidrBlock ?? ""),
      AZ: sanitizeForOutput(sub.AvailabilityZone ?? ""),
      AvailIPs: `${sub.AvailableIpAddressCount ?? 0}`,
      Public: sub.MapPublicIpOnLaunch ? "yes" : "no",
      VPC: sanitizeForOutput(sub.VpcId ?? ""),
    };
  });
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, subnets.length, shown.length, 0);

  const baseHints: string[] = [
    "Use tl_vpc_topology_snapshot for full VPC topology view",
    "Use tl_route_table_analysis to check routing for these subnets",
    ...(lowCapacity > 0 ? [`WARNING: ${lowCapacity} subnet(s) with fewer than 10 available IPs`] : []),
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${subnets.length} subnets processed. Pass cursor="${nextToken}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated && nextToken
    ? { ...pagination, hasMore: true, nextCursor: nextToken }
    : pagination;

  return { content: trimmed, hints, pagination: finalPagination };
};
