// Logs Tool — log_patterns (PRO tier)
// Aggregates logs by message pattern for a service, computing count and pct of total.
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogPatternsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue, TIMEFRAME_MS } from "./queryHelpers.js";

interface PatternRow {
  pattern: string;
  count: string;
  pct_of_total: string;
  sample_message: string;
}

interface Bucket {
  by: Record<string, string>;
  computes: Record<string, number>;
}

export const logPatternsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogPatternsParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe]!;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = params.detail as DetailLevel;
  const service = params.service;
  const env = params.environment;

  const query = `service:${escapeQueryValue(service)} env:${escapeQueryValue(env)}`;

  const raw = (await ctx.provider.aggregateLogs({
    filter: { query, from, to },
    group_by: [{ facet: "@message_pattern", limit: 20 }],
    compute: [{ aggregation: "count" }],
  })) as { data?: { buckets?: Bucket[] } };

  const buckets = raw.data?.buckets ?? [];

  if (buckets.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Compute total count for pct_of_total
  const totalCount = buckets.reduce(
    (sum, b) => sum + (b.computes["c0"] ?? 0),
    0,
  );

  // Build rows
  const rows: PatternRow[] = buckets.map((b) => {
    const count = b.computes["c0"] ?? 0;
    const pct = totalCount > 0 ? (count / totalCount) * 100 : 0;
    const patternValue = b.by["@message_pattern"] ?? "unknown";
    const sample = patternValue.length > 120 ? patternValue.slice(0, 117) + "..." : patternValue;

    return {
      pattern: patternValue,
      count: String(count),
      pct_of_total: pct.toFixed(1),
      sample_message: sample,
    };
  });

  // Sort by count descending
  rows.sort((a, b) => (parseInt(b.count, 10) || 0) - (parseInt(a.count, 10) || 0));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers = ["pattern", "count", "pct_of_total", "sample_message"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} distinct patterns`
    : `Found ${rows.length} distinct patterns`);

  if (shownRows.length > 0) {
    const top = shownRows[0]!;
    hints.push(`Top pattern covers ${top.pct_of_total}% of logs`);
  }

  // Assemble output
  const header = `# log_patterns response (${detail} mode)\n\n## Log Patterns (${service}, last ${params.timeframe}, ${env})\n\n`;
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
