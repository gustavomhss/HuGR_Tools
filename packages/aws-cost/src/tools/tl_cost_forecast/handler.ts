import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import type { CostForecastParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { GetCostForecastCommand } from "@aws-sdk/client-cost-explorer";

export const costForecastHandler = async (
  rawParams: CostForecastParams,
  ctx: ToolContext<AwsCostProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const days = params.forecast_days ?? 30;
  const granularity = params.granularity ?? "MONTHLY";
  const start = new Date();
  start.setDate(start.getDate() + 1);
  const end = new Date();
  end.setDate(end.getDate() + days);

  const response = await ctx.provider.costexplorer.send(new GetCostForecastCommand({
    TimePeriod: { Start: start.toISOString().slice(0, 10), End: end.toISOString().slice(0, 10) },
    Metric: "UNBLENDED_COST",
    Granularity: granularity,
  }));

  const forecasts = response.ForecastResultsByTime ?? [];
  if (forecasts.length === 0) {
    throw noDataError("cost forecast", "the specified time range");
  }

  const totalMean = parseFloat(response.Total?.Amount ?? "0");
  const sections: string[] = [];
  sections.push("## Cost Forecast");
  sections.push(`Forecast period: ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}`);
  sections.push(`Estimated total: $${totalMean.toFixed(2)}`);
  sections.push("");

  const headers = ["Period", "MeanCost", "LowerBound", "UpperBound"];
  const rows = forecasts.map(f => ({
    Period: sanitizeForOutput(f.TimePeriod?.Start ?? ""),
    MeanCost: `$${parseFloat(f.MeanValue ?? "0").toFixed(2)}`,
    LowerBound: `$${parseFloat(f.PredictionIntervalLowerBound ?? "0").toFixed(2)}`,
    UpperBound: `$${parseFloat(f.PredictionIntervalUpperBound ?? "0").toFixed(2)}`,
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, forecasts.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_monthly_cost_breakdown to see historical spending",
      "Use tl_savings_plan_coverage to optimize future costs",
    ],
    pagination,
  };
};
