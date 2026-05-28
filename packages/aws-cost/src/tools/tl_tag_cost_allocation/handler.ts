import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import type { TagCostAllocationParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { GetCostAndUsageCommand } from "@aws-sdk/client-cost-explorer";

export const tagCostAllocationHandler = async (
  rawParams: TagCostAllocationParams,
  ctx: ToolContext<AwsCostProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const tagKey = params.tag_key ?? "Environment";
  const months = params.months ?? 1;
  const end = new Date();
  const start = new Date();
  start.setMonth(start.getMonth() - months);

  const response = await ctx.provider.costexplorer.send(new GetCostAndUsageCommand({
    TimePeriod: { Start: start.toISOString().slice(0, 10), End: end.toISOString().slice(0, 10) },
    Granularity: "MONTHLY",
    Metrics: ["UnblendedCost"],
    GroupBy: [{ Type: "TAG", Key: tagKey }],
  }));

  const results = response.ResultsByTime ?? [];
  if (results.length === 0) {
    throw noDataError("tag cost allocation", `tag=${tagKey}`);
  }

  const tagTotals: Record<string, number> = {};
  let grandTotal = 0;
  for (const period of results) {
    for (const group of period.Groups ?? []) {
      const tag = group.Keys?.[0] ?? `${tagKey}$`;
      const amount = parseFloat(group.Metrics?.["UnblendedCost"]?.Amount ?? "0");
      tagTotals[tag] = (tagTotals[tag] ?? 0) + amount;
      grandTotal += amount;
    }
  }

  const sorted = Object.entries(tagTotals).sort((a, b) => b[1] - a[1]);
  const sections: string[] = [];
  sections.push(`## Tag Cost Allocation: ${sanitizeForOutput(tagKey)}`);
  sections.push(`Grand Total: $${grandTotal.toFixed(2)}`);
  sections.push(`Distinct values: ${sorted.length}`);
  sections.push("");

  const headers = ["TagValue", "Cost", "Percentage"];
  const rows = sorted.slice(0, 20).map(([tag, amount]) => ({
    TagValue: sanitizeForOutput(tag),
    Cost: `$${amount.toFixed(2)}`,
    Percentage: grandTotal > 0 ? `${((amount / grandTotal) * 100).toFixed(1)}%` : "0%",
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, sorted.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_monthly_cost_breakdown for service-level breakdown",
      `Untagged resources appear as '${tagKey}$' — consider implementing a tagging policy`,
    ],
    pagination,
  };
};
