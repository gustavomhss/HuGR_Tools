// Tool: latency_breakdown (PRO tier)
// Breaks down latency by span type for a service, computing total, avg, count, and pct.
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LatencyBreakdownParams } from "../manifest.js";
import {
  formatYAML,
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

interface LatencyEntry {
  span_type: string;
  total_ms: number;
  avg_ms: number;
  count: number;
  pct_of_trace: number;
}

interface Bucket {
  by: Record<string, string>;
  computes: Record<string, number>;
}

export const latencyBreakdownHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LatencyBreakdownParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";

  // Build query
  let query = `service:${escapeQueryValue(service)} env:${escapeQueryValue(env)}`;
  if (params.resource) {
    query += ` resource_name:${escapeQueryValue(params.resource)}`;
  }

  const raw = (await ctx.provider.aggregateSpans({
    filter: { query, from, to },
    group_by: [{ facet: "@span.type" }],
    compute: [
      { aggregation: "sum", metric: "@duration" },
      { aggregation: "count" },
    ],
  })) as { data?: { buckets?: Bucket[] } };

  const buckets = raw.data?.buckets ?? [];

  if (buckets.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Compute total duration for pct_of_trace
  const totalDurationNs = buckets.reduce(
    (sum, b) => sum + (b.computes["c0"] ?? 0),
    0,
  );
  const totalDurationMs = totalDurationNs / 1_000_000;

  // Build entries
  const entries: LatencyEntry[] = buckets.map((b) => {
    const sumNs = b.computes["c0"] ?? 0;
    const count = b.computes["c1"] ?? 0;
    const totalMs = sumNs / 1_000_000;
    const avgMs = count > 0 ? totalMs / count : 0;
    const pct = totalDurationMs > 0 ? (totalMs / totalDurationMs) * 100 : 0;

    return {
      span_type: b.by["@span.type"] ?? "unknown",
      total_ms: parseFloat(totalMs.toFixed(2)),
      avg_ms: parseFloat(avgMs.toFixed(2)),
      count,
      pct_of_trace: parseFloat(pct.toFixed(1)),
    };
  });

  // Sort by total_ms descending (highest latency contributor first)
  entries.sort((a, b) => b.total_ms - a.total_ms);

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownEntries = entries.slice(0, maxResults);

  // Build YAML structure
  const yamlData: Record<string, unknown> = {};
  for (const entry of shownEntries) {
    yamlData[entry.span_type] = {
      total_ms: entry.total_ms,
      avg_ms: entry.avg_ms,
      count: entry.count,
      pct_of_trace: `${entry.pct_of_trace}%`,
    };
  }

  const yaml = formatYAML(yamlData);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  if (shownEntries.length > 0) {
    const top = shownEntries[0]!;
    hints.push(`${top.pct_of_trace}% of latency in ${top.span_type} spans`);
  }

  // Self time: sum of non-child spans or smallest contributor
  // Approximate self time as the service's own processing (non-db, non-http, non-cache)
  const selfTypes = entries.filter(
    (e) =>
      e.span_type !== "sql" &&
      e.span_type !== "db" &&
      e.span_type !== "http" &&
      e.span_type !== "cache" &&
      e.span_type !== "redis" &&
      e.span_type !== "cassandra" &&
      e.span_type !== "grpc",
  );
  const selfTimeMs = selfTypes.reduce((sum, e) => sum + e.total_ms, 0);
  hints.push(`Self time: ${selfTimeMs.toFixed(2)}ms`);

  hints.push(
    `${entries.length} span type(s), ${totalDurationMs.toFixed(2)}ms total in last ${params.timeframe}`,
  );

  if (params.resource) {
    hints.push(`Filtered to resource: ${params.resource}`);
  }

  // Assemble output
  let content = `# latency_breakdown response (${detail} mode)\n\n`;
  content += `## Latency Breakdown (${service}, last ${params.timeframe}, ${env})\n\n`;
  content += yaml;
  content += `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content: finalContent, pagination } = enforceTokenBudget(
    content,
    budget,
    entries.length,
    shownEntries.length,
    0,
  );

  return { content: finalContent, hints, pagination };
};
