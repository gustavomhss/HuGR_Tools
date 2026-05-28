import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import type { ReservedInstanceUtilizationParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { GetReservationUtilizationCommand } from "@aws-sdk/client-cost-explorer";

export const reservedInstanceUtilizationHandler = async (
  rawParams: ReservedInstanceUtilizationParams,
  ctx: ToolContext<AwsCostProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const months = params.months ?? 3;
  const end = new Date();
  const start = new Date();
  start.setMonth(start.getMonth() - months);

  const response = await ctx.provider.costexplorer.send(new GetReservationUtilizationCommand({
    TimePeriod: { Start: start.toISOString().slice(0, 10), End: end.toISOString().slice(0, 10) },
    GroupBy: [{ Type: "DIMENSION", Key: "SERVICE" }],
  }));

  const groups = response.UtilizationsByTime ?? [];
  if (groups.length === 0) {
    throw noDataError("reservation utilization", "the specified time range");
  }

  const total = response.Total;
  const sections: string[] = [];
  sections.push("## Reserved Instance Utilization");
  sections.push(`Period: ${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}`);
  if (total) {
    sections.push(`Overall Utilization: ${sanitizeForOutput(total.UtilizationPercentage ?? "N/A")}%`);
    sections.push(`Net Savings: $${sanitizeForOutput(total.NetRISavings ?? "0")}`);
  }
  sections.push("");

  const allGroups: Array<{ service: string; util: string; cost: string }> = [];
  for (const period of groups) {
    for (const g of period.Groups ?? []) {
      allGroups.push({
        service: g.Key ?? "Unknown",
        util: g.Utilization?.UtilizationPercentage ?? "0",
        cost: g.Utilization?.TotalActualHours ?? "0",
      });
    }
  }

  if (allGroups.length > 0) {
    const headers = ["Service", "Utilization%", "ActualHours"];
    const rows = allGroups.slice(0, 20).map(g => ({
      Service: sanitizeForOutput(g.service),
      "Utilization%": g.util,
      ActualHours: g.cost,
    }));
    sections.push(formatCSV(headers, rows));
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, allGroups.length, allGroups.length, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_savings_plan_coverage to check Savings Plans coverage",
      "Low utilization indicates over-provisioned reservations",
    ],
    pagination,
  };
};
