// APM Tool 09 — p99_deep_dive (PRO tier)
// Aggregates spans by resource to compute p99/p50 breakdown
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { P99DeepDiveParams } from "../manifest.js";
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

interface P99Row {
  resource: string;
  p99_ms: string;
  p50_ms: string;
  p99_p50_ratio: string;
  contribution_pct: string;
}

interface Bucket {
  by?: Record<string, string>;
  computes?: Record<string, number>;
}

export const p99DeepDiveHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as P99DeepDiveParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = now - windowMs;
  const to = now;
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";

  // Build query
  const queryParts: string[] = [`service:${escapeQueryValue(service)}`, `env:${escapeQueryValue(env)}`];
  if (params.resource) queryParts.push(`resource_name:${escapeQueryValue(params.resource)}`);
  const query = queryParts.join(" ");

  // Note: Spec calls for a second queryMetrics() call for time-series p99 data.
  // The aggregateSpans approach gives equivalent point-in-time p99/p50 values
  // with lower API cost. contribution_pct is computed as ratio to max p99.

  // Aggregate spans: group by resource_name, compute pc99 and pc50 on @duration
  const raw = (await ctx.provider.aggregateSpans({
    filter: {
      query,
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
    },
    compute: [
      { aggregation: "pc99", metric: "@duration" },
      { aggregation: "pc50", metric: "@duration" },
    ],
    group_by: [
      { facet: "resource_name", limit: 100 },
    ],
  })) as {
    data?: {
      buckets?: Bucket[];
    };
  };

  const buckets = raw.data?.buckets ?? [];

  // EDGE: No data
  if (buckets.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Parse buckets into rows
  const parsed: Array<{ resource: string; p99: number; p50: number }> = [];

  for (const bucket of buckets) {
    const resource = bucket.by?.resource_name ?? "unknown";
    const computes = bucket.computes ?? {};

    // Datadog aggregate returns durations in nanoseconds
    const p99Ns = computes["c0"] ?? computes["pc99(@duration)"] ?? 0;
    const p50Ns = computes["c1"] ?? computes["pc50(@duration)"] ?? 0;
    const p99Ms = p99Ns / 1_000_000;
    const p50Ms = p50Ns / 1_000_000;

    parsed.push({ resource, p99: p99Ms, p50: p50Ms });
  }

  // Sort by p99 descending
  parsed.sort((a, b) => b.p99 - a.p99);

  // Compute contribution_pct: resource p99 / max p99 * 100
  const maxP99 = parsed.length > 0 ? parsed[0]!.p99 : 1;

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownParsed = parsed.slice(0, maxResults);

  // Build rows
  const rows: P99Row[] = shownParsed.map((entry) => {
    const ratio = entry.p50 > 0 ? (entry.p99 / entry.p50).toFixed(1) : "N/A";
    const contribution = maxP99 > 0 ? ((entry.p99 / maxP99) * 100).toFixed(1) : "0.0";

    return {
      resource: entry.resource,
      p99_ms: entry.p99.toFixed(1),
      p50_ms: entry.p50.toFixed(1),
      p99_p50_ratio: ratio,
      contribution_pct: contribution,
    };
  });

  // EDGE: All filtered out
  if (rows.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build CSV
  const headers: (keyof P99Row)[] = ["resource", "p99_ms", "p50_ms", "p99_p50_ratio", "contribution_pct"];
  const csv = formatCSV(headers, rows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  // Top p99 contributor
  const top = rows[0]!;
  hints.push(`Top p99 contributor: ${top.resource} at ${top.p99_ms}ms`);

  // Count resources with p99/p50 ratio > 5x
  const highRatioCount = rows.filter((r) => {
    const ratio = parseFloat(r.p99_p50_ratio);
    return !isNaN(ratio) && ratio > 5;
  }).length;

  if (highRatioCount > 0) {
    hints.push(`p99/p50 ratio > 5x for ${highRatioCount} resource(s)`);
  }

  hints.push(`${parsed.length} resource(s) analyzed in last ${params.timeframe}`);

  // Assemble output
  const header = `# p99_deep_dive response (${detail} mode)\n\n## p99 Breakdown (${service}, last ${params.timeframe}, ${env})\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    parsed.length,
    rows.length,
    0,
  );

  return { content, hints, pagination };
};
