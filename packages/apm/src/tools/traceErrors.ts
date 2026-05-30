// Tool: trace_errors (PRO tier)
// Searches error traces for a service, optionally filtered by resource.
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { TraceErrorsParams } from "../manifest.js";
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

interface ErrorTraceRow {
  trace_id: string;
  resource: string;
  error_type: string;
  error_message: string;
  timestamp: string;
  duration_ms: string;
}

interface SpanAttributes {
  trace_id?: string;
  resource_name?: string;
  resource?: string;
  duration?: number;
  timestamp?: string;
  start?: string;
  error?: {
    type?: string;
    message?: string;
    stack?: string;
  };
  attributes?: Record<string, unknown>;
  meta?: Record<string, unknown>;
}

interface SpanEntry {
  attributes?: SpanAttributes;
}

export const traceErrorsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as TraceErrorsParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";

  // Build query
  let query = `service:${escapeQueryValue(service)} env:${escapeQueryValue(env)} status:error`;
  if (params.resource) {
    query += ` resource_name:${escapeQueryValue(params.resource)}`;
  }

  const raw = (await ctx.provider.searchSpansAdvanced({
    filter: { query, from, to },
    page: { limit: 100 },
  })) as { data?: SpanEntry[]; meta?: unknown };

  const spans = raw.data ?? [];

  if (spans.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build rows
  const rows: ErrorTraceRow[] = spans.map((span) => {
    const attrs = span.attributes ?? {};
    const errorObj = attrs.error ?? {};
    const nestedAttrs = (attrs.attributes ?? {}) as Record<string, unknown>;
    const nestedError = (nestedAttrs["error"] ?? {}) as Record<string, unknown>;

    const errorType =
      errorObj.type ??
      (nestedError["type"] as string | undefined) ??
      "unknown";

    const rawMessage =
      errorObj.message ??
      (nestedError["message"] as string | undefined) ??
      errorObj.stack ??
      (nestedError["stack"] as string | undefined) ??
      "";
    // First line only
    const errorMessage = String(rawMessage).split("\n")[0]?.trim() ?? "";

    const traceId = attrs.trace_id ?? "unknown";
    const resource = attrs.resource_name ?? attrs.resource ?? "unknown";
    const durationNs = attrs.duration ?? 0;
    const durationMs = durationNs / 1_000_000;
    const timestamp = attrs.timestamp ?? attrs.start ?? new Date(now).toISOString();

    return {
      trace_id: traceId,
      resource,
      error_type: errorType,
      error_message: truncate(errorMessage, 120),
      timestamp: formatTimestamp(timestamp),
      duration_ms: durationMs.toFixed(2),
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers = ["trace_id", "resource", "error_type", "error_message", "timestamp", "duration_ms"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Group errors by type for hints
  const errorTypeCounts = new Map<string, number>();
  for (const row of rows) {
    const prev = errorTypeCounts.get(row.error_type) ?? 0;
    errorTypeCounts.set(row.error_type, prev + 1);
  }

  // Find top error type
  let topErrorType = "unknown";
  let topErrorCount = 0;
  for (const [errType, count] of errorTypeCounts.entries()) {
    if (count > topErrorCount) {
      topErrorType = errType;
      topErrorCount = count;
    }
  }

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  hints.push(`${rows.length} error traces in timeframe`);

  if (topErrorCount > 0) {
    hints.push(`Top error: ${topErrorType} (${topErrorCount} occurrences)`);
  }

  hints.push(`${errorTypeCounts.size} distinct error type(s)`);

  if (params.resource) {
    hints.push(`Filtered to resource: ${params.resource}`);
  }

  // Assemble output
  let content = `# trace_errors response (${detail} mode)\n\n`;
  content += `## Error Traces (${service}, last ${params.timeframe}, ${env})\n\n`;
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

// --- Helpers ---

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + "...";
}

function formatTimestamp(ts: string): string {
  try {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return ts;
    return d.toISOString().replace("T", " ").slice(0, 19) + "Z";
  } catch {
    return ts;
  }
}
