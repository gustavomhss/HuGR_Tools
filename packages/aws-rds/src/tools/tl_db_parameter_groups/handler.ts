import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import type { DbParameterGroupsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeDBParameterGroupsCommand } from "@aws-sdk/client-rds";

export const dbParameterGroupsHandler = async (
  rawParams: DbParameterGroupsParams,
  ctx: ToolContext<RDSProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DbParameterGroupsParams;

  const cmd = params.group_name
    ? new DescribeDBParameterGroupsCommand({ DBParameterGroupName: params.group_name })
    : new DescribeDBParameterGroupsCommand({});

  const response = await ctx.provider.rds.send(cmd);
  const groups = response.DBParameterGroups ?? [];

  if (groups.length === 0) {
    throw noDataError(params.group_name ?? "parameter groups", "this account/region");
  }

  // Family distribution
  const familyCounts: Record<string, number> = {};
  for (const g of groups) {
    const fam = g.DBParameterGroupFamily ?? "unknown";
    familyCounts[fam] = (familyCounts[fam] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## DB Parameter Groups (${groups.length})`);
  sections.push("");

  sections.push("Family Distribution:");
  for (const [fam, count] of Object.entries(familyCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${fam}: ${count}`);
  }
  sections.push("");

  const headers = ["Name", "Family", "Description"];
  const rows = groups.map(g => ({
    Name: sanitizeForOutput(g.DBParameterGroupName ?? ""),
    Family: sanitizeForOutput(g.DBParameterGroupFamily ?? ""),
    Description: sanitizeForOutput(g.Description ?? "").slice(0, 60),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, groups.length, groups.length, 0);

  const hints: string[] = [
    "Custom parameter groups allow tuning database engine settings",
    "Use tl_db_instance_health to see which parameter group an instance uses",
    "Default parameter groups cannot be modified — create a custom group to change settings",
  ];

  return { content: trimmed, hints, pagination };
};
