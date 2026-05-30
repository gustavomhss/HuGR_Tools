// Tool: service_operations (PRO tier)
// Aggregates by resource_name for a service, computing requests, p99, throughput, error rate.
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { ServiceOperationsParams } from "../manifest.js";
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

interface OperationRow {
  resource: string;
  requests: string;
  p99_ms: string;
  throughput_rpm: string;
  error_rate_pct: string;
}

interface Bucket {
  by: Record<string, string>;
  computes: Record<string, number>;
}

export const serviceOperationsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ServiceOperationsParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";
  const timeframeMinutes = windowMs / 60_000;

  const query = `service:${escapeQueryValue(service)} env:${escapeQueryValue(env)}`;

  const [raw, errorRaw] = (await Promise.all([
    ctx.provider.aggregateSpans({
      filter: { query, from, to },
      group_by: [{ facet: "resource_name" }],
      compute: [
        { aggregation: "count" },
        { aggregation: "pc99", metric: "@duration" },
        { aggregation: "sum", metric: "@duration" },
      ],
    }),
    ctx.provider.aggregateSpans({
      filter: { query: `${query} status:error`, from, to },
      group_by: [{ facet: "resource_name" }],
      compute: [{ aggregation: "count" }],
    }),
  ])) as [{ data?: { buckets?: Bucket[] } }, { data?: { buckets?: Bucket[] } }];

  const buckets = raw.data?.buckets ?? [];
  const errorBuckets = errorRaw.data?.buckets ?? [];

  // Build error count map: resource_name -> error count
  const errorCountMap = new Map<string, number>();
  for (const eb of errorBuckets) {
    const resource = eb.by["resource_name"] ?? "unknown";
    errorCountMap.set(resource, eb.computes["c0"] ?? 0);
  }

  if (buckets.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build rows
  const rows: OperationRow[] = buckets.map((b) => {
    const requests = b.computes["c0"] ?? 0;
    const p99Ns = b.computes["c1"] ?? 0;
    // Datadog durations are in nanoseconds — convert to ms
    const p99Ms = p99Ns / 1_000_000;
    const throughputRpm = timeframeMinutes > 0 ? requests / timeframeMinutes : 0;

    const resource = b.by["resource_name"] ?? "unknown";
    const errorCount = errorCountMap.get(resource) ?? 0;
    const errorRatePct = requests > 0 ? (errorCount / requests) * 100 : 0;

    return {
      resource,
      requests: String(requests),
      p99_ms: p99Ms.toFixed(2),
      throughput_rpm: throughputRpm.toFixed(2),
      error_rate_pct: errorRatePct.toFixed(1),
    };
  });

  // Sort by request count descending
  rows.sort((a, b) => parseInt(b.requests, 10) - parseInt(a.requests, 10));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers = ["resource", "requests", "p99_ms", "throughput_rpm", "error_rate_pct"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  hints.push(`${rows.length} operations found`);

  // Slowest operation by p99
  const slowest = [...rows].sort(
    (a, b) => parseFloat(b.p99_ms) - parseFloat(a.p99_ms),
  )[0];
  if (slowest) {
    hints.push(`Slowest: ${slowest.resource} (p99 ${slowest.p99_ms}ms)`);
  }

  const totalRequests = rows.reduce(
    (sum, r) => sum + parseInt(r.requests, 10),
    0,
  );
  hints.push(`${totalRequests} total requests in last ${params.timeframe}`);

  // Assemble output
  let content = `# service_operations response (${detail} mode)\n\n`;
  content += `## Operations (${service}, last ${params.timeframe}, ${env})\n\n`;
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
