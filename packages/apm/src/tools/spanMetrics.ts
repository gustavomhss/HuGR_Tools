// APM Tool 16 — span_metrics (PRO tier)
// Lists configured span-based metrics via listSpansMetrics
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SpanMetricsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface SpanMetricRow {
  metric_id: string;
  filter: string;
  group_by: string;
  compute_type: string;
}

export const spanMetricsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as SpanMetricsParams;
  const detail = (params.detail ?? "concise") as DetailLevel;

  // Fetch all span-based metrics
  const raw = (await ctx.provider.listSpansMetrics()) as {
    data?: Array<{
      id?: string;
      attributes?: {
        filter?: { query?: string };
        group_by?: Array<{ tag_key?: string }>;
        compute?: { aggregation_type?: string };
        [key: string]: unknown;
      };
    }>;
  };

  const metrics = raw.data ?? [];

  // EDGE-SM-001: No data
  if (metrics.length === 0) {
    throw noDataError("span_metrics", "configuration");
  }

  // Build rows
  const rows: SpanMetricRow[] = metrics.map((metric) => {
    const attrs = metric.attributes ?? {};
    const filterQuery = attrs.filter?.query ?? "";
    const groupByTags = (attrs.group_by ?? [])
      .map((g) => g.tag_key ?? "")
      .filter(Boolean)
      .join(", ");
    const computeType = attrs.compute?.aggregation_type ?? "";

    return {
      metric_id: metric.id ?? "unknown",
      filter: filterQuery,
      group_by: groupByTags || "none",
      compute_type: computeType || "N/A",
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof SpanMetricRow)[] = ["metric_id", "filter", "group_by", "compute_type"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`${rows.length} span-based metrics configured`);

  // Assemble output
  const header = `# span_metrics response (${detail} mode)\n\n## Span Metrics\n\n`;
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
