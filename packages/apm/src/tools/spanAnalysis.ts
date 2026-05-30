// Tool: span_analysis (PRO tier)
// Aggregates spans by type for a service, computing count, avg duration, and pct of total.
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SpanAnalysisParams } from "../manifest.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
  noDataError,
} from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue } from "./queryHelpers.js";

const TIMEFRAME_MS: Record<string, number> = {
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
};

interface SpanTypeRow {
  span_type: string;
  count: string;
  avg_duration_ms: string;
  pct_of_total: string;
}

interface Bucket {
  by: Record<string, string>;
  computes: Record<string, number>;
}

export const spanAnalysisHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as SpanAnalysisParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";

  const query = `service:${escapeQueryValue(service)} env:${escapeQueryValue(env)}`;

  const raw = (await ctx.provider.aggregateSpans({
    filter: { query, from, to },
    group_by: [{ facet: "@span.type" }],
    compute: [
      { aggregation: "count" },
      { aggregation: "avg", metric: "@duration" },
    ],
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
  const rows: SpanTypeRow[] = buckets.map((b) => {
    const count = b.computes["c0"] ?? 0;
    const avgNs = b.computes["c1"] ?? 0;
    // Datadog durations are in nanoseconds — convert to ms
    const avgMs = avgNs / 1_000_000;
    const pct = totalCount > 0 ? (count / totalCount) * 100 : 0;

    return {
      span_type: b.by["@span.type"] ?? "unknown",
      count: String(count),
      avg_duration_ms: avgMs.toFixed(2),
      pct_of_total: pct.toFixed(1),
    };
  });

  // Sort by count descending
  rows.sort((a, b) => parseInt(b.count, 10) - parseInt(a.count, 10));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers = ["span_type", "count", "avg_duration_ms", "pct_of_total"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  if (shownRows.length > 0) {
    const top = shownRows[0]!;
    hints.push(`Top span type: ${top.span_type} (${top.pct_of_total}%)`);
  }

  // DB spans hint
  const dbRow = rows.find(
    (r) => r.span_type === "sql" || r.span_type === "db" || r.span_type === "cassandra" || r.span_type === "redis",
  );
  if (dbRow) {
    hints.push(`DB spans: ${dbRow.avg_duration_ms}ms avg`);
  }

  hints.push(`${rows.length} span type(s), ${totalCount} total spans in last ${params.timeframe}`);

  // Assemble output
  let content = `# span_analysis response (${detail} mode)\n\n`;
  content += `## Span Types (${service}, last ${params.timeframe}, ${env})\n\n`;
  content += csv;
  content += `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content: finalContent, pagination } = enforceTokenBudget(
    content,
    budget,
    rows.length,
    shownRows.length,
    0,
  );

  return { content: finalContent, hints, pagination };
};
