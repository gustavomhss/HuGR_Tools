import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import type { ServiceCostTrendParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { GetCostAndUsageCommand } from "@aws-sdk/client-cost-explorer";

export const serviceCostTrendHandler = async (
  rawParams: ServiceCostTrendParams,
  ctx: ToolContext<AwsCostProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const months = params.months ?? 6;
  const end = new Date();
  const start = new Date();
  start.setMonth(start.getMonth() - months);

  const filter = params.service ? { Dimensions: { Key: "SERVICE" as const, Values: [params.service] } } : undefined;

  const response = await ctx.provider.costexplorer.send(new GetCostAndUsageCommand({
    TimePeriod: { Start: start.toISOString().slice(0, 10), End: end.toISOString().slice(0, 10) },
    Granularity: "MONTHLY",
    Metrics: ["UnblendedCost"],
    GroupBy: [{ Type: "DIMENSION", Key: "SERVICE" }],
    Filter: filter,
  }));

  const results = response.ResultsByTime ?? [];
  if (results.length === 0) {
    throw noDataError("cost trend", "the specified time range");
  }

  const sections: string[] = [];
  sections.push(`## Service Cost Trend (${months} months)`);
  sections.push(`Period: ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}`);
  if (params.service) sections.push(`Filter: ${sanitizeForOutput(params.service)}`);
  sections.push("");

  const headers = ["Period", "Service", "Cost"];
  const rows: Array<Record<string, string>> = [];
  for (const period of results) {
    for (const group of period.Groups ?? []) {
      rows.push({
        Period: sanitizeForOutput(period.TimePeriod?.Start ?? ""),
        Service: sanitizeForOutput(group.Keys?.[0] ?? ""),
        Cost: `$${parseFloat(group.Metrics?.["UnblendedCost"]?.Amount ?? "0").toFixed(2)}`,
      });
    }
  }

  sections.push(formatCSV(headers, rows.slice(0, 50)));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, Math.min(rows.length, 50), 0);

  return {
    content: trimmed,
    hints: ["Use tl_cost_forecast to project future costs", "Use tl_tag_cost_allocation for tag-based breakdown"],
    pagination,
  };
};
