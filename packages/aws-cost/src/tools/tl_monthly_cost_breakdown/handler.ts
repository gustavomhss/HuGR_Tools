import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import type { MonthlyCostBreakdownParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { GetCostAndUsageCommand } from "@aws-sdk/client-cost-explorer";

export const monthlyCostBreakdownHandler = async (
  rawParams: MonthlyCostBreakdownParams,
  ctx: ToolContext<AwsCostProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const months = params.months ?? 3;
  const granularity = params.granularity ?? "MONTHLY";

  const end = new Date();
  const start = new Date();
  start.setMonth(start.getMonth() - months);

  const response = await ctx.provider.costexplorer.send(new GetCostAndUsageCommand({
    TimePeriod: {
      Start: start.toISOString().slice(0, 10),
      End: end.toISOString().slice(0, 10),
    },
    Granularity: granularity,
    Metrics: ["UnblendedCost"],
    GroupBy: [{ Type: "DIMENSION", Key: "SERVICE" }],
  }));

  const results = response.ResultsByTime ?? [];
  if (results.length === 0) {
    throw noDataError("cost data", "the specified time range");
  }

  const serviceTotals: Record<string, number> = {};
  let grandTotal = 0;

  for (const period of results) {
    for (const group of period.Groups ?? []) {
      const service = group.Keys?.[0] ?? "Unknown";
      const amount = parseFloat(group.Metrics?.["UnblendedCost"]?.Amount ?? "0");
      serviceTotals[service] = (serviceTotals[service] ?? 0) + amount;
      grandTotal += amount;
    }
  }

  const sorted = Object.entries(serviceTotals).sort((a, b) => b[1] - a[1]);

  const sections: string[] = [];
  sections.push(`## Monthly Cost Breakdown (${months} months)`);
  sections.push(`Grand Total: $${grandTotal.toFixed(2)}`);
  sections.push(`Period: ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}`);
  sections.push(`Services: ${sorted.length}`);
  sections.push("");

  const headers = ["Service", "Cost", "Percentage"];
  const rows = sorted.slice(0, 20).map(([service, amount]) => ({
    Service: sanitizeForOutput(service),
    Cost: `$${amount.toFixed(2)}`,
    Percentage: grandTotal > 0 ? `${((amount / grandTotal) * 100).toFixed(1)}%` : "0%",
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, sorted.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_cost_forecast to predict future spending",
    "Use tl_tag_cost_allocation to see costs by tag",
    "Use tl_cost_anomaly_detection to find spending anomalies",
  ];

  return { content: trimmed, hints, pagination };
};
