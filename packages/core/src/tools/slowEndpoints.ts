// SS-025: Tool 07 — slow_endpoints (PRO tier)
// 2 APIs parallel (Spans, Metrics), per-endpoint p99/p50, delta vs 24h baseline
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SlowEndpointsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import { noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

// Timeframe string -> milliseconds
const TIMEFRAME_MS: Record<string, number> = {
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
};

interface EndpointRow {
  endpoint: string;
  p99_ms: string;
  p50_ms: string;
  requests: string;
  delta_vs_24h_pct: string;
  status: string;
}

interface EndpointStats {
  durations: number[];
  count: number;
}

export const slowEndpointsHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as SlowEndpointsParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = now - windowMs;
  const to = now;
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";

  // INV-SE-001: 2 API calls in parallel (Spans + Metrics baseline)
  const [spansResult, baselineResult] = await Promise.allSettled([
    fetchSpans(ctx, service, env, from, to),
    fetchBaseline(ctx, service, env, now),
  ]);

  const spansByResource = spansResult.status === "fulfilled" ? spansResult.value : new Map<string, EndpointStats>();
  const baselineP99 = baselineResult.status === "fulfilled" ? baselineResult.value : null;

  // Track degradation
  const degraded: string[] = [];
  if (spansResult.status === "rejected") degraded.push("Spans API unavailable");
  if (baselineResult.status === "rejected") degraded.push("Metrics API unavailable (baseline)");

  // Build rows from span data
  const rows: EndpointRow[] = [];

  for (const [resource, stats] of spansByResource.entries()) {
    const p99 = computePercentile(stats.durations, 0.99);
    const p50 = computePercentile(stats.durations, 0.50);

    // Apply min_latency_ms filter
    if (params.min_latency_ms !== undefined && p99 < params.min_latency_ms) {
      continue;
    }

    // Delta vs 24h baseline
    let deltaPct = "N/A";
    if (baselineP99 !== null && baselineP99 > 0) {
      const delta = ((p99 - baselineP99) / baselineP99) * 100;
      deltaPct = `${delta >= 0 ? "+" : ""}${delta.toFixed(1)}%`;
    }

    // INV-SE-002: Status derivation
    const status = deriveStatus(p99, deltaPct);

    rows.push({
      endpoint: resource,
      p99_ms: p99.toFixed(1),
      p50_ms: p50.toFixed(1),
      requests: String(stats.count),
      delta_vs_24h_pct: deltaPct,
      status,
    });
  }

  // Sort by p99 descending (slowest first)
  rows.sort((a, b) => parseFloat(b.p99_ms) - parseFloat(a.p99_ms));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // EDGE-SE-001: No data
  if (shownRows.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build CSV
  const headers = ["endpoint", "p99_ms", "p50_ms", "requests", "delta_vs_24h_pct", "status"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  const slowCount = rows.filter((r) => r.status === "SLOW").length;
  const degradedCount = rows.filter((r) => r.status === "DEGRADED").length;

  if (slowCount > 0) {
    hints.push(`${slowCount} endpoint(s) with p99 > 500ms`);
  }
  if (degradedCount > 0) {
    hints.push(`${degradedCount} endpoint(s) degraded vs 24h baseline (delta > 50%)`);
  }
  if (slowCount === 0 && degradedCount === 0) {
    hints.push("All endpoints within normal latency range");
  }

  // Slowest endpoint hint
  if (shownRows.length > 0) {
    const slowest = shownRows[0]!;
    hints.push(`Slowest: ${slowest.endpoint} at ${slowest.p99_ms}ms p99 (${slowest.requests} reqs)`);
  }

  // Total requests across all endpoints
  const totalRequests = rows.reduce((sum, r) => sum + parseInt(r.requests, 10), 0);
  hints.push(`${rows.length} endpoint(s), ${totalRequests} total requests in last ${params.timeframe}`);

  if (baselineP99 !== null) {
    hints.push(`24h baseline p99: ${baselineP99.toFixed(1)}ms`);
  }

  // Degradation hints
  for (const d of degraded) {
    hints.push(`Partial data: ${d}`);
  }

  // Assemble output
  const header = `# slow_endpoints response (${detail} mode)\n\n## Endpoints (${service}, last ${params.timeframe}, ${env})\n\n`;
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

// --- Data fetchers ---

async function fetchSpans(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<Map<string, EndpointStats>> {
  const filter = `service:${service} env:${env}`;
  const raw = (await ctx.provider.querySpans(filter, from, to)) as {
    data?: Array<{
      attributes?: {
        resource_name?: string;
        duration?: number;
        resource?: string;
        attributes?: Record<string, unknown>;
      };
    }>;
  };

  const byResource = new Map<string, EndpointStats>();

  for (const span of raw.data ?? []) {
    const attrs = span.attributes ?? {};
    const resource = attrs.resource_name ?? attrs.resource ?? "unknown";
    const durationNs = attrs.duration ?? 0;
    // Datadog spans report duration in nanoseconds — convert to ms
    const durationMs = durationNs / 1_000_000;

    if (!byResource.has(resource)) {
      byResource.set(resource, { durations: [], count: 0 });
    }

    const stats = byResource.get(resource)!;
    stats.durations.push(durationMs);
    stats.count++;
  }

  return byResource;
}

async function fetchBaseline(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  now: number,
): Promise<number | null> {
  const baselineFrom = now - 24 * 60 * 60_000;
  const baselineTo = now;
  const query = `p99:trace.http.request.duration{service:${service},env:${env}}`;

  const raw = (await ctx.provider.queryMetrics(query, baselineFrom, baselineTo)) as {
    series?: Array<{ pointlist?: Array<[number, number]> }>;
  };

  const points = raw?.series?.[0]?.pointlist;
  if (!points || points.length === 0) return null;

  // Average of all p99 values over the 24h window as baseline
  const sum = points.reduce((acc, [, val]) => acc + (val ?? 0), 0);
  const avg = sum / points.length;

  // Datadog metrics return duration in seconds — convert to ms
  return avg * 1000;
}

// --- Helpers ---

function computePercentile(values: number[], percentile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil(percentile * sorted.length) - 1;
  return sorted[Math.max(0, index)]!;
}

// INV-SE-002: Deterministic status derivation
// SLOW if p99 > 500ms, DEGRADED if delta > 50%, OK otherwise
function deriveStatus(p99Ms: number, deltaPct: string): string {
  if (p99Ms > 500) return "SLOW";

  if (deltaPct !== "N/A") {
    const numericDelta = parseFloat(deltaPct.replace("%", "").replace("+", ""));
    if (!isNaN(numericDelta) && numericDelta > 50) return "DEGRADED";
  }

  return "OK";
}
