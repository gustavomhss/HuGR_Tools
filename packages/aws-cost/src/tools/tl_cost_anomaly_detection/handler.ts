import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import type { CostAnomalyDetectionParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { GetAnomalyMonitorsCommand, GetAnomaliesCommand } from "@aws-sdk/client-cost-explorer";

export const costAnomalyDetectionHandler = async (
  rawParams: CostAnomalyDetectionParams,
  ctx: ToolContext<AwsCostProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  const limit = params.limit ?? 20;

  const monitorsResp = await ctx.provider.costexplorer.send(new GetAnomalyMonitorsCommand({ MaxResults: 100 }));
  const monitors = monitorsResp.AnomalyMonitors ?? [];

  const end = new Date();
  const start = new Date();
  start.setDate(start.getDate() - 90);

  const anomaliesResp = await ctx.provider.costexplorer.send(new GetAnomaliesCommand({
    DateInterval: { StartDate: start.toISOString().slice(0, 10), EndDate: end.toISOString().slice(0, 10) },
    MaxResults: limit,
  }));
  const anomalies = anomaliesResp.Anomalies ?? [];

  const sections: string[] = [];
  sections.push("## Cost Anomaly Detection");
  sections.push(`Monitors configured: ${monitors.length}`);
  sections.push(`Anomalies found (last 90d): ${anomalies.length}`);
  sections.push("");

  if (monitors.length > 0) {
    sections.push("### Monitors");
    const mHeaders = ["Name", "Type", "Dimension"];
    const mRows = monitors.slice(0, 10).map(m => ({
      Name: sanitizeForOutput(m.MonitorName ?? ""),
      Type: sanitizeForOutput(m.MonitorType ?? ""),
      Dimension: sanitizeForOutput(m.MonitorDimension ?? "N/A"),
    }));
    sections.push(formatCSV(mHeaders, mRows));
    sections.push("");
  }

  if (anomalies.length > 0) {
    sections.push("### Anomalies");
    const aHeaders = ["ID", "Impact", "StartDate", "RootCause"];
    const aRows = anomalies.slice(0, limit).map(a => ({
      ID: sanitizeForOutput(a.AnomalyId ?? ""),
      Impact: `$${parseFloat(String(a.Impact?.TotalImpact ?? "0")).toFixed(2)}`,
      StartDate: sanitizeForOutput(a.AnomalyStartDate ?? ""),
      RootCause: sanitizeForOutput(a.RootCauses?.[0]?.Service ?? "Unknown"),
    }));
    sections.push(formatCSV(aHeaders, aRows));
  } else if (monitors.length === 0) {
    throw noDataError("anomaly monitors", "this account");
  } else {
    sections.push("No anomalies detected in the last 90 days.");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, anomalies.length, anomalies.length, 0);

  const hints: string[] = [
    "Use tl_monthly_cost_breakdown to see overall cost trends",
    "Use tl_cost_forecast to predict future spending",
    ...(anomalies.length > 0 ? [`${anomalies.length} anomaly(ies) detected — review root causes`] : []),
  ];

  return { content: trimmed, hints, pagination };
};
