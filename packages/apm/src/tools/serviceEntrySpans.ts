// APM Tool 13 — service_entry_spans (PRO tier)
// Aggregates top-level entry spans by resource via aggregateSpans
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { ServiceEntrySpansParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue } from "./queryHelpers.js";

// Timeframe string -> milliseconds
const TIMEFRAME_MS: Record<string, number> = {
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
};

interface EntrySpanRow {
  resource: string;
  requests: string;
  avg_duration_ms: string;
  error_rate_pct: string;
}

interface Bucket {
  by?: Record<string, string>;
  computes?: Record<string, number>;
}

export const serviceEntrySpansHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ServiceEntrySpansParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";

  const query = `service:${escapeQueryValue(service)} env:${escapeQueryValue(env)} @_top_level:1`;
  const timeframeMinutes = windowMs / 60_000;

  // Aggregate top-level entry spans grouped by resource_name (total + error in parallel)
  const [raw, errorRaw] = (await Promise.all([
    ctx.provider.aggregateSpans({
      filter: { query, from, to },
      group_by: [{ facet: "resource_name" }],
      compute: [
        { aggregation: "count" },
        { aggregation: "avg", metric: "@duration" },
      ],
    }),
    ctx.provider.aggregateSpans({
      filter: { query: `${query} status:error`, from, to },
      group_by: [{ facet: "resource_name" }],
      compute: [{ aggregation: "count" }],
    }),
  ])) as [
    { data?: { buckets?: Bucket[] } },
    { data?: { buckets?: Bucket[] } },
  ];

  const buckets = raw.data?.buckets ?? [];
  const errorBuckets = errorRaw.data?.buckets ?? [];

  // Build error count map: resource_name -> error count
  const errorCountMap = new Map<string, number>();
  for (const eb of errorBuckets) {
    const resource = eb.by?.["resource_name"] ?? "unknown";
    errorCountMap.set(resource, eb.computes?.["c0"] ?? 0);
  }

  // EDGE-SES-001: No data
  if (buckets.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build rows
  const rows: EntrySpanRow[] = buckets.map((bucket) => {
    const resource = bucket.by?.["resource_name"] ?? "unknown";
    const computes = bucket.computes ?? {};
    const count = computes["c0"] ?? computes["count"] ?? 0;
    const avgDurationNs = computes["c1"] ?? computes["avg"] ?? 0;
    // Datadog durations in nanoseconds — convert to ms
    const avgDurationMs = avgDurationNs / 1_000_000;

    const errorCount = errorCountMap.get(resource) ?? 0;
    const errorRatePct = count > 0 ? (errorCount / count) * 100 : 0;

    return {
      resource,
      requests: String(Math.round(count)),
      avg_duration_ms: avgDurationMs.toFixed(1),
      error_rate_pct: errorRatePct.toFixed(1),
    };
  });

  // Sort by request count descending
  rows.sort((a, b) => parseInt(b.requests, 10) - parseInt(a.requests, 10));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof EntrySpanRow)[] = ["resource", "requests", "avg_duration_ms", "error_rate_pct"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`${rows.length} entry points for ${service}`);
  if (shownRows.length > 0) {
    const top = shownRows[0]!;
    const reqPerMin = timeframeMinutes > 0 ? parseInt(top.requests, 10) / timeframeMinutes : 0;
    hints.push(`Top entry: ${top.resource} (${reqPerMin.toFixed(1)} req/min)`);
  }

  // Assemble output
  const header = `# service_entry_spans response (${detail} mode)\n\n## Entry Spans (${service}, last ${params.timeframe}, ${env})\n\n`;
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
