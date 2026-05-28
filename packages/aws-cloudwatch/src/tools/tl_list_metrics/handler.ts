import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import type { ListMetricsParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListMetricsCommand } from "@aws-sdk/client-cloudwatch";

export const listMetricsHandler = async (rawParams: ListMetricsParams, ctx: ToolContext<AwsCloudWatchProvider>): Promise<ToolResult> => {
  const params = rawParams;

  const response = await ctx.provider.metrics.send(new ListMetricsCommand({
    Namespace: params.namespace,
    MetricName: params.metric_name,
  }));

  const metrics = response.Metrics ?? [];

  if (metrics.length === 0) {
    throw noDataError("metrics", params.namespace ? `namespace=${params.namespace}` : "this account/region");
  }

  // Namespace distribution
  const nsCounts: Record<string, number> = {};
  for (const m of metrics) {
    const ns = m.Namespace ?? "unknown";
    nsCounts[ns] = (nsCounts[ns] ?? 0) + 1;
  }

  const sections: string[] = [];
  sections.push(`## CloudWatch Metrics (${metrics.length})`);
  sections.push("");

  sections.push("Namespace Distribution:");
  for (const [ns, count] of Object.entries(nsCounts).sort((a, b) => b[1] - a[1])) {
    sections.push(`  ${ns}: ${count}`);
  }
  sections.push("");

  const shown = metrics.slice(0, params.limit ?? 50);
  const headers = ["Namespace", "MetricName", "Dimensions"];
  const rows = shown.map(m => ({
    Namespace: sanitizeForOutput(m.Namespace ?? ""),
    MetricName: sanitizeForOutput(m.MetricName ?? ""),
    Dimensions: (m.Dimensions ?? []).map(d => `${d.Name}=${d.Value}`).join("; ").slice(0, 80),
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, metrics.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_get_metric_data to query data for a specific metric",
    "Use tl_get_metric_statistics for statistical summary of a metric",
    "Use tl_alarm_coverage_gap to find metrics without alarm coverage",
  ];

  return { content: trimmed, hints, pagination };
};
