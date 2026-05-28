import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import type { SavingsPlanCoverageParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { GetSavingsPlansCoverageCommand } from "@aws-sdk/client-cost-explorer";

export const savingsPlanCoverageHandler = async (
  rawParams: SavingsPlanCoverageParams,
  ctx: ToolContext<AwsCostProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const months = params.months ?? 1;
  const end = new Date();
  const start = new Date();
  start.setMonth(start.getMonth() - months);

  const response = await ctx.provider.costexplorer.send(new GetSavingsPlansCoverageCommand({
    TimePeriod: { Start: start.toISOString().slice(0, 10), End: end.toISOString().slice(0, 10) },
  }));

  const coverages = response.SavingsPlansCoverages ?? [];
  if (coverages.length === 0) {
    throw noDataError("savings plan coverage", "the specified time range");
  }

  const sections: string[] = [];
  sections.push("## Savings Plans Coverage");
  sections.push(`Period: ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}`);
  sections.push(`Data points: ${coverages.length}`);
  sections.push("");

  const headers = ["Period", "CoveragePercent", "SpendCoveredBySP", "OnDemandCost"];
  const rows = coverages.slice(0, 30).map(c => ({
    Period: sanitizeForOutput(c.TimePeriod?.Start ?? ""),
    CoveragePercent: sanitizeForOutput(c.Coverage?.CoveragePercentage ?? "0"),
    SpendCoveredBySP: `$${sanitizeForOutput(c.Coverage?.SpendCoveredBySavingsPlans ?? "0")}`,
    OnDemandCost: `$${sanitizeForOutput(c.Coverage?.OnDemandCost ?? "0")}`,
  }));
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, coverages.length, rows.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_reserved_instance_utilization for RI-specific metrics",
      "Low coverage percentage means high on-demand spend — consider purchasing Savings Plans",
    ],
    pagination,
  };
};
