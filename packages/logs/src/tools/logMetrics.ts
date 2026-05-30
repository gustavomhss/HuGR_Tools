// Logs Tool — log_metrics (PRO tier)
// Lists configured log-based metrics via listLogMetrics
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogMetricsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface LogMetricRow {
  metric_id: string;
  filter_query: string;
  group_by: string;
  compute_type: string;
}

export const logMetricsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogMetricsParams;
  const detail = params.detail as DetailLevel;

  // Fetch all log-based metrics
  const raw = (await ctx.provider.listLogMetrics()) as {
    data?: Array<{
      id?: string;
      type?: string;
      attributes?: {
        filter?: { query?: string };
        group_by?: Array<string | { path?: string; tag_name?: string }>;
        compute?: {
          aggregation_type?: string;
          path?: string;
          include_percentiles?: boolean;
        };
        [key: string]: unknown;
      };
    }>;
  };

  const metrics = raw.data ?? [];

  // Build rows
  const rows: LogMetricRow[] = metrics.map((metric) => ({
    metric_id: metric.id ?? "unknown",
    filter_query: metric.attributes?.filter?.query ?? "",
    group_by: (metric.attributes?.group_by ?? []).map((g) =>
      typeof g === "string" ? g : g.path ?? g.tag_name ?? "unknown"
    ).join(";"),
    compute_type: metric.attributes?.compute?.aggregation_type ?? "count",
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogMetricRow)[] = ["metric_id", "filter_query", "group_by", "compute_type"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} log-based metrics configured`
    : `${rows.length} log-based metrics configured`);

  // Assemble output
  const header = `# log_metrics response (${detail} mode)\n\n## Log Metrics\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    rows.length,
    shownRows.length,
    0,
  );

  return { content, hints, pagination };
};
