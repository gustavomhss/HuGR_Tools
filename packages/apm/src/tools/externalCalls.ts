// APM Tool 12 — external_calls (PRO tier)
// Aggregates external HTTP calls by host via aggregateSpans
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { ExternalCallsParams } from "../manifest.js";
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

interface ExternalCallRow {
  host: string;
  requests: string;
  avg_latency_ms: string;
  error_rate_pct: string;
}

interface Bucket {
  by?: Record<string, string>;
  computes?: Record<string, number>;
}

export const externalCallsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ExternalCallsParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";

  const query = `service:${escapeQueryValue(service)} env:${escapeQueryValue(env)} @span.type:http`;

  // Aggregate external HTTP calls grouped by host (total + error in parallel)
  const [raw, errorRaw] = (await Promise.all([
    ctx.provider.aggregateSpans({
      filter: { query, from, to },
      group_by: [{ facet: "@http.url_details.host" }],
      compute: [
        { aggregation: "count" },
        { aggregation: "avg", metric: "@duration" },
      ],
    }),
    ctx.provider.aggregateSpans({
      filter: { query: `${query} status:error`, from, to },
      group_by: [{ facet: "@http.url_details.host" }],
      compute: [{ aggregation: "count" }],
    }),
  ])) as [
    { data?: { buckets?: Bucket[] } },
    { data?: { buckets?: Bucket[] } },
  ];

  const buckets = raw.data?.buckets ?? [];
  const errorBuckets = errorRaw.data?.buckets ?? [];

  // Build error count map: host -> error count
  const errorCountMap = new Map<string, number>();
  for (const eb of errorBuckets) {
    const host = eb.by?.["@http.url_details.host"] ?? "unknown";
    errorCountMap.set(host, eb.computes?.["c0"] ?? 0);
  }

  // EDGE-EC-001: No data
  if (buckets.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build rows
  const rows: ExternalCallRow[] = buckets.map((bucket) => {
    const host = bucket.by?.["@http.url_details.host"] ?? "unknown";
    const computes = bucket.computes ?? {};
    const count = computes["c0"] ?? computes["count"] ?? 0;
    const avgDurationNs = computes["c1"] ?? computes["avg"] ?? 0;
    // Datadog durations in nanoseconds — convert to ms
    const avgLatencyMs = avgDurationNs / 1_000_000;

    const errorCount = errorCountMap.get(host) ?? 0;
    const errorRatePct = count > 0 ? (errorCount / count) * 100 : 0;

    return {
      host,
      requests: String(Math.round(count)),
      avg_latency_ms: avgLatencyMs.toFixed(1),
      error_rate_pct: errorRatePct.toFixed(1),
    };
  });

  // Sort by request count descending
  rows.sort((a, b) => parseInt(b.requests, 10) - parseInt(a.requests, 10));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof ExternalCallRow)[] = ["host", "requests", "avg_latency_ms", "error_rate_pct"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Find slowest host for hints
  const slowest = [...shownRows].sort(
    (a, b) => parseFloat(b.avg_latency_ms) - parseFloat(a.avg_latency_ms),
  )[0];

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`${rows.length} external hosts called`);
  if (slowest) {
    hints.push(`Slowest: ${slowest.host} (${slowest.avg_latency_ms}ms avg)`);
  }

  // Assemble output
  const header = `# external_calls response (${detail} mode)\n\n## External Calls (${service}, last ${params.timeframe}, ${env})\n\n`;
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
