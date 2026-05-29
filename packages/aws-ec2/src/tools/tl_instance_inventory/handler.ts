import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { InstanceInventoryParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeInstancesCommand, type Filter, type Instance } from "@aws-sdk/client-ec2";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const instanceInventoryHandler = async (
  rawParams: InstanceInventoryParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const maxItems = params.limit ?? 50;

  const filters: Filter[] = [];
  if (params.state_filter) {
    filters.push({ Name: "instance-state-name", Values: [params.state_filter] });
  }

  const instances: Instance[] = [];
  let nextToken: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const resp = await ctx.provider.ec2.send(new DescribeInstancesCommand({
      InstanceIds: params.instance_ids,
      Filters: filters.length > 0 ? filters : undefined,
      MaxResults: Math.min(maxItems, 1000),
      NextToken: nextToken,
    }));
    instances.push(...(resp.Reservations ?? []).flatMap(r => r.Instances ?? []));
    nextToken = resp.NextToken;
    if (!nextToken) break;
  }
  if (nextToken) truncated = true;

  if (instances.length === 0) {
    throw noDataError("instances", params.state_filter ? `state=${params.state_filter}` : "this account/region");
  }

  // State distribution
  const stateCounts: Record<string, number> = {};
  const typeCounts: Record<string, number> = {};
  for (const inst of instances) {
    const state = inst.State?.Name ?? "unknown";
    stateCounts[state] = (stateCounts[state] ?? 0) + 1;
    const itype = inst.InstanceType ?? "unknown";
    typeCounts[itype] = (typeCounts[itype] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## EC2 Instances (${instances.length})`);
  sections.push("");

  // State distribution
  sections.push("State Distribution:");
  for (const [state, count] of Object.entries(stateCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${state}: ${count}`);
  }
  sections.push("");

  // Type distribution (top 5)
  sections.push("Instance Type Distribution (top 5):");
  const sortedTypes = Object.entries(typeCounts).sort((a, b) => b[1] - a[1]).slice(0, 5);
  for (const [itype, count] of sortedTypes) {
    sections.push(`  ${itype}: ${count}`);
  }
  sections.push("");

  // Instances table
  const maxResults = getMaxResults("concise");
  const shown = instances.slice(0, maxResults);

  const headers = ["ID", "Name", "Type", "State", "AZ", "PrivateIP", "PublicIP", "VPC", "LaunchTime"];
  const rows = shown.map(inst => {
    const nameTag = inst.Tags?.find(t => t.Key === "Name");
    return {
      ID: sanitizeForOutput(inst.InstanceId ?? ""),
      Name: sanitizeForOutput(nameTag?.Value ?? "-"),
      Type: sanitizeForOutput(inst.InstanceType ?? ""),
      State: sanitizeForOutput(inst.State?.Name ?? ""),
      AZ: sanitizeForOutput(inst.Placement?.AvailabilityZone ?? ""),
      PrivateIP: sanitizeForOutput(inst.PrivateIpAddress ?? "-"),
      PublicIP: sanitizeForOutput(inst.PublicIpAddress ?? "-"),
      VPC: sanitizeForOutput(inst.VpcId ?? "-"),
      LaunchTime: sanitizeForOutput(inst.LaunchTime?.toISOString().slice(0, 10) ?? ""),
    };
  });

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, instances.length, shown.length, 0);

  const baseHints: string[] = [
    "Use tl_instance_health_triage with an instance_id for deep health inspection",
    "Use tl_security_group_audit to check security group rules",
    "Use tl_ebs_volume_health to audit attached volumes",
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${instances.length} items processed. Pass cursor="${nextToken}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true, nextCursor: nextToken } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};
