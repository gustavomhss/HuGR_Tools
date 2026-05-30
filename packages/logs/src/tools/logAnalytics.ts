// Logs Tool — log_analytics (PRO tier)
// Runs custom aggregation queries on Datadog logs with flexible group_by and compute.
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogAnalyticsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError, escapeQueryFilter } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue, TIMEFRAME_MS } from "./queryHelpers.js";

interface Bucket {
  by: Record<string, string>;
  computes: Record<string, number>;
}

export const logAnalyticsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogAnalyticsParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe]!;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = params.detail as DetailLevel;
  const env = params.environment;

  // Build query — escape user-provided query to prevent DSL operator injection (R7 MEDIUM)
  const safeUserQuery = escapeQueryFilter(params.query);
  const query = `${safeUserQuery} env:${escapeQueryValue(env)}`;

  // Build compute — only include metric if provided and compute is not "count"
  const compute: Record<string, string>[] = [];
  if (params.compute === "count") {
    compute.push({ aggregation: "count" });
  } else {
    const computeEntry: Record<string, string> = { aggregation: params.compute };
    if (params.metric) {
      computeEntry["metric"] = params.metric;
    }
    compute.push(computeEntry);
  }

  const raw = (await ctx.provider.aggregateLogs({
    filter: { query, from, to },
    group_by: [{ facet: params.group_by }],
    compute,
  })) as { data?: { buckets?: Bucket[] } };

  const buckets = raw.data?.buckets ?? [];

  if (buckets.length === 0) {
    throw noDataError(params.query, params.timeframe);
  }

  // Column names based on params
  const groupByCol = params.group_by;
  const computeCol = `${params.compute}_value`;

  // Build rows
  const rows: Record<string, string>[] = buckets.map((b) => {
    const groupValue = b.by[params.group_by] ?? "unknown";
    const computeValue = b.computes["c0"] ?? 0;

    return {
      [groupByCol]: groupValue,
      [computeCol]: String(computeValue),
    };
  });

  // Sort by compute value descending
  rows.sort(
    (a, b) => (parseFloat(b[computeCol] ?? "0") || 0) - (parseFloat(a[computeCol] ?? "0") || 0),
  );

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers = [groupByCol, computeCol];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} groups`
    : `Found ${rows.length} groups`);

  if (shownRows.length > 0) {
    const top = shownRows[0]!;
    hints.push(`Top group: ${top[groupByCol]}`);
  }

  // Assemble output
  const header = `# log_analytics response (${detail} mode)\n\n## Log Analytics (${params.query}, last ${params.timeframe}, ${env})\n\n`;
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
