import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { AvailabilityZoneMapParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeAvailabilityZonesCommand } from "@aws-sdk/client-ec2";

export const availabilityZoneMapHandler = async (
  rawParams: AvailabilityZoneMapParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const response = await ctx.provider.ec2.send(new DescribeAvailabilityZonesCommand({
    ZoneNames: params.zone_names,
    AllAvailabilityZones: true,
  }));

  const zones = response.AvailabilityZones ?? [];
  if (zones.length === 0) {
    throw noDataError("availability zones", "this region");
  }

  const typeCounts: Record<string, number> = {};
  const stateCounts: Record<string, number> = {};
  for (const z of zones) {
    const t = z.ZoneType ?? "unknown";
    typeCounts[t] = (typeCounts[t] ?? 0) + 1;
    const s = z.State ?? "unknown";
    stateCounts[s] = (stateCounts[s] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## Availability Zones (${zones.length})`);
  sections.push("");

  sections.push("State:");
  for (const [s, count] of Object.entries(stateCounts)) {
    sections.push(`  ${s}: ${count}`);
  }
  sections.push("Type:");
  for (const [t, count] of Object.entries(typeCounts)) {
    sections.push(`  ${t}: ${count}`);
  }
  sections.push("");

  const headers = ["Name", "ZoneID", "State", "Type", "Group"];
  const rows = zones.map(z => ({
    Name: sanitizeForOutput(z.ZoneName ?? ""),
    ZoneID: sanitizeForOutput(z.ZoneId ?? ""),
    State: sanitizeForOutput(z.State ?? ""),
    Type: sanitizeForOutput(z.ZoneType ?? ""),
    Group: sanitizeForOutput(z.GroupName ?? ""),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, zones.length, zones.length, 0);

  const hints: string[] = [
    "Use tl_subnet_capacity_overview to see subnet distribution across AZs",
    "Use tl_region_service_map for cross-region overview",
    "Zone IDs (e.g., use1-az1) are consistent across accounts, unlike zone names",
  ];

  return { content: trimmed, hints };
};
