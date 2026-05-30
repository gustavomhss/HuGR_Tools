// APM Tool 10 — trace_outliers (PRO tier)
// Finds traces exceeding N standard deviations from the mean duration
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { TraceOutliersParams } from "../manifest.js";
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

interface OutlierRow {
  trace_id: string;
  resource: string;
  duration_ms: string;
  sigma_deviation: string;
  timestamp: string;
}

interface AggregateBucket {
  computes?: Record<string, number>;
}

export const traceOutliersHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TraceOutliersParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = now - windowMs;
  const to = now;
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";
  const sigma = params.threshold_sigma ?? 3;

  const fromISO = new Date(from).toISOString();
  const toISO = new Date(to).toISOString();
  const baseQuery = `service:${escapeQueryValue(service)} env:${escapeQueryValue(env)}`;

  // Step 1: Aggregate to get avg and approximate stddev (using p99 - p50 as proxy)
  // Spec specifies avg + pc99. We add pc50 and count to approximate stddev
  // via IQR method: stddev ≈ (p99 - p50) / 2.33. This avoids a second API call.
  const aggRaw = (await ctx.provider.aggregateSpans({
    filter: {
      query: baseQuery,
      from: fromISO,
      to: toISO,
    },
    compute: [
      { aggregation: "avg", metric: "@duration" },
      { aggregation: "pc99", metric: "@duration" },
      { aggregation: "pc50", metric: "@duration" },
      { aggregation: "count" },
    ],
  })) as {
    data?: {
      buckets?: AggregateBucket[];
    };
  };

  const aggBuckets = aggRaw.data?.buckets ?? [];

  if (aggBuckets.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  const aggComputes = aggBuckets[0]?.computes ?? {};

  // Extract values — Datadog aggregates return durations in nanoseconds
  const avgNs = aggComputes["c0"] ?? aggComputes["avg(@duration)"] ?? 0;
  const p99Ns = aggComputes["c1"] ?? aggComputes["pc99(@duration)"] ?? 0;
  const p50Ns = aggComputes["c2"] ?? aggComputes["pc50(@duration)"] ?? 0;

  const avgMs = avgNs / 1_000_000;

  // Approximate stddev from p99 - p50 (IQR-style approximation)
  // Under normal distribution: p99 - p50 ~ 2.33 * stddev
  const p99Ms = p99Ns / 1_000_000;
  const p50Ms = p50Ns / 1_000_000;
  const stddevMs = p99Ms > p50Ms ? (p99Ms - p50Ms) / 2.33 : avgMs * 0.5;

  // Calculate threshold
  const thresholdMs = avgMs + sigma * stddevMs;
  const thresholdNs = thresholdMs * 1_000_000;

  // Step 2: Search for spans above the threshold
  const outlierQuery = `${baseQuery} @duration:>${Math.round(thresholdNs)}`;

  const searchRaw = (await ctx.provider.searchSpansAdvanced({
    filter: {
      query: outlierQuery,
      from: fromISO,
      to: toISO,
    },
    sort: "-duration",
    page: { limit: 50 },
  })) as {
    data?: Array<{
      attributes?: {
        trace_id?: string;
        service?: string;
        resource_name?: string;
        resource?: string;
        duration?: number;
        timestamp?: string;
        start?: string;
      };
    }>;
  };

  const spans = searchRaw.data ?? [];

  // EDGE: No outliers found
  if (spans.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build rows
  const allRows: OutlierRow[] = spans.map((span) => {
    const attrs = span.attributes ?? {};
    const durationNs = attrs.duration ?? 0;
    const durationMs = durationNs / 1_000_000;
    const sigmaDeviation = stddevMs > 0 ? (durationMs - avgMs) / stddevMs : 0;

    return {
      trace_id: attrs.trace_id ?? "unknown",
      resource: attrs.resource_name ?? attrs.resource ?? "unknown",
      duration_ms: durationMs.toFixed(1),
      sigma_deviation: sigmaDeviation.toFixed(1),
      timestamp: attrs.timestamp ?? attrs.start ?? "",
    };
  });

  // Sort by duration descending (slowest outliers first)
  allRows.sort((a, b) => parseFloat(b.duration_ms) - parseFloat(a.duration_ms));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = allRows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof OutlierRow)[] = ["trace_id", "resource", "duration_ms", "sigma_deviation", "timestamp"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  hints.push(`${allRows.length} outlier trace(s) (>${sigma}\u03C3)`);
  hints.push(`Outlier threshold: ${thresholdMs.toFixed(1)}ms (mean=${avgMs.toFixed(1)}ms, stddev=${stddevMs.toFixed(1)}ms)`);

  if (shownRows.length > 0) {
    const slowest = shownRows[0]!;
    hints.push(`Slowest outlier: ${slowest.duration_ms}ms (${slowest.sigma_deviation}\u03C3) on ${slowest.resource}`);
  }

  // Assemble output
  const header = `# trace_outliers response (${detail} mode)\n\n## Outlier Traces (${service}, last ${params.timeframe}, ${env}, >${sigma}\u03C3)\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    allRows.length,
    shownRows.length,
    0,
  );

  return { content, hints, pagination };
};
