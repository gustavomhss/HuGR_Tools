// APM Tool 01 — trace_search (FREE tier)
// Searches distributed traces via searchSpansAdvanced POST API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { TraceSearchParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "@hugr-datadog/shared";
import { noDataError } from "@hugr-datadog/shared";
import { escapeQueryValue } from "./queryHelpers.js";

// Timeframe string -> milliseconds
const TIMEFRAME_MS: Record<string, number> = {
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
};

interface TraceRow {
  trace_id: string;
  service: string;
  resource: string;
  status: string;
  duration_ms: string;
  timestamp: string;
}

export const traceSearchHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TraceSearchParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = now - windowMs;
  const to = now;
  const service = params.service;
  const env = params.environment ?? "production";
  const limit = params.limit ?? 10;

  // Build query string with optional filters
  const queryParts: string[] = [`service:${escapeQueryValue(service)}`, `env:${escapeQueryValue(env)}`];
  if (params.resource) queryParts.push(`resource:${escapeQueryValue(params.resource)}`);
  if (params.status) queryParts.push(`status:${escapeQueryValue(params.status)}`);
  if (params.min_duration_ms !== undefined) queryParts.push(`@duration:>${params.min_duration_ms}ms`);
  const query = queryParts.join(" ");

  // Call searchSpansAdvanced (POST)
  const raw = (await ctx.provider.searchSpansAdvanced({
    filter: {
      query,
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
    },
    page: { limit },
  })) as {
    data?: Array<{
      attributes?: {
        trace_id?: string;
        service?: string;
        resource_name?: string;
        resource?: string;
        status?: string;
        duration?: number;
        timestamp?: string;
        start?: string;
      };
    }>;
  };

  const spans = raw.data ?? [];

  // EDGE-TS-001: No data
  if (spans.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build rows
  const rows: TraceRow[] = spans.map((span) => {
    const attrs = span.attributes ?? {};
    const durationNs = attrs.duration ?? 0;
    const durationMs = durationNs / 1_000_000;

    return {
      trace_id: attrs.trace_id ?? "unknown",
      service: attrs.service ?? service,
      resource: attrs.resource_name ?? attrs.resource ?? "unknown",
      status: attrs.status ?? "ok",
      duration_ms: durationMs.toFixed(1),
      timestamp: attrs.timestamp ?? attrs.start ?? "",
    };
  });

  // Compute stats for hints
  const errorCount = rows.filter((r) => r.status === "error").length;
  const durations = rows.map((r) => parseFloat(r.duration_ms)).filter((d) => !isNaN(d));
  const p99 = computePercentile(durations, 0.99);

  // Build CSV
  const headers: (keyof TraceRow)[] = ["trace_id", "service", "resource", "status", "duration_ms", "timestamp"];
  const csv = formatCSV(headers, rows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`Found ${rows.length} traces matching filters`);
  if (errorCount > 0) {
    hints.push(`${errorCount} with errors`);
  }
  if (durations.length > 0) {
    hints.push(`p99 duration: ${p99.toFixed(1)}ms`);
  }

  // Assemble output
  const header = `# trace_search response\n\n## Traces (${service}, last ${params.timeframe}, ${env})\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement (trace_search has no detail param — use concise)
  const budget = getTokenBudget("concise", ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    rows.length,
    rows.length,
    0,
  );

  return { content, hints, pagination };
};

// --- Helpers ---

function computePercentile(values: number[], percentile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.ceil(percentile * sorted.length) - 1;
  return sorted[Math.max(0, index)]!;
}
