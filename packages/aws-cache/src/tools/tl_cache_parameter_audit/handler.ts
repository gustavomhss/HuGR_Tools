import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCacheProvider } from "../../adapter/client.js";
import type { CacheParameterAuditParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { DescribeCacheParameterGroupsCommand } from "@aws-sdk/client-elasticache";

export const cacheParameterAuditHandler = async (
  params: CacheParameterAuditParams,
  ctx: ToolContext<AwsCacheProvider>,
): Promise<ToolResult> => {
  const limit = params.limit ?? 20;

  const response = await ctx.provider.elasticache.send(new DescribeCacheParameterGroupsCommand({ MaxRecords: Math.min(limit, 100) }));
  const groups = response.CacheParameterGroups ?? [];

  if (groups.length === 0) {
    throw noDataError("cache parameter groups", "this account/region");
  }

  const sections: string[] = [];
  sections.push(`## Cache Parameter Group Audit (${groups.length})`);
  sections.push("");

  const headers = ["GroupName", "Family", "Description", "IsGlobal"];
  const rows = groups.map(g => ({
    GroupName: sanitizeForOutput(g.CacheParameterGroupName ?? ""),
    Family: sanitizeForOutput(g.CacheParameterGroupFamily ?? ""),
    Description: sanitizeForOutput(g.Description ?? "").slice(0, 60),
    IsGlobal: g.IsGlobal ? "Yes" : "No",
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, groups.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_cache_cluster_health to see which clusters use these parameter groups",
      "Custom parameter groups allow tuning maxmemory-policy, timeout, etc.",
    ],
    pagination,
  };
};
