import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { EC2Provider } from "../../adapter/client.js";
import type { RegionServiceMapParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeRegionsCommand } from "@aws-sdk/client-ec2";

export const regionServiceMapHandler = async (
  rawParams: RegionServiceMapParams,
  ctx: ToolContext<EC2Provider>,
): Promise<ToolResult> => {
  const params = rawParams;

  const response = await ctx.provider.ec2.send(new DescribeRegionsCommand({
    RegionNames: params.region_names,
    AllRegions: true,
  }));

  const regions = response.Regions ?? [];
  if (regions.length === 0) {
    throw noDataError("regions", "AWS");
  }

  const optInCounts: Record<string, number> = {};
  for (const r of regions) {
    const status = r.OptInStatus ?? "unknown";
    optInCounts[status] = (optInCounts[status] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## AWS Regions (${regions.length})`);
  sections.push("");
  sections.push("Opt-In Status:");
  for (const [s, count] of Object.entries(optInCounts)) {
    sections.push(`  ${s}: ${count}`);
  }
  sections.push("");

  const sorted = [...regions].sort((a, b) => (a.RegionName ?? "").localeCompare(b.RegionName ?? ""));
  const headers = ["Region", "Endpoint", "OptInStatus"];
  const rows = sorted.map(r => ({
    Region: sanitizeForOutput(r.RegionName ?? ""),
    Endpoint: sanitizeForOutput(r.Endpoint ?? ""),
    OptInStatus: sanitizeForOutput(r.OptInStatus ?? ""),
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, regions.length, regions.length, 0);

  const hints: string[] = [
    "Use tl_availability_zone_map for AZ details within a specific region",
    "Opt-in regions must be explicitly enabled in the AWS Management Console",
  ];

  return { content: trimmed, hints };
};
