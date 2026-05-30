// Logs Tool — log_errors (FREE tier)
// Searches error and critical logs for a service
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogErrorsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue, TIMEFRAME_MS, truncate, formatTimestamp } from "./queryHelpers.js";

interface LogErrorRow {
  timestamp: string;
  source: string;
  message: string;
  error_kind: string;
}

interface LogAttributes {
  timestamp?: string;
  date?: string;
  service?: string;
  status?: string;
  message?: string;
  tags?: string[];
  attributes?: {
    source?: string;
    error?: {
      kind?: string;
      type?: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  error?: {
    kind?: string;
    type?: string;
    [key: string]: unknown;
  };
}

interface LogEntry {
  id?: string;
  type?: string;
  attributes?: LogAttributes;
}

export const logErrorsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogErrorsParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe]!;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = params.detail as DetailLevel;
  const service = params.service;
  const env = params.environment;

  // Build query — filter for error and critical status, include environment
  const query = `service:${escapeQueryValue(service)} env:${escapeQueryValue(env)} status:(error OR critical)`;

  // Call searchLogsAdvanced (POST)
  const raw = (await ctx.provider.searchLogsAdvanced({
    filter: {
      query,
      from,
      to,
    },
    sort: "-timestamp",
    page: { limit: getMaxResults(detail) },
  })) as { data?: LogEntry[] };

  const logs = raw.data ?? [];

  // EDGE-TS-001: No data
  if (logs.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build rows
  const rows: LogErrorRow[] = logs.filter(Boolean).map((log) => {
    const attrs = log.attributes ?? {};
    const nestedAttrs = attrs.attributes ?? {};

    // Extract source from nested attributes or tags
    let source = nestedAttrs.source ?? "";
    if (!source && attrs.tags) {
      const sourceTag = attrs.tags.find((t) => t.startsWith("source:"));
      if (sourceTag) source = sourceTag.slice("source:".length);
    }

    // Extract error_kind from error object (top-level or nested)
    const errorObj = attrs.error ?? nestedAttrs.error ?? {};
    const errorKind = errorObj.kind ?? errorObj.type ?? "unknown";

    // Truncate message to 200 chars
    const rawMessage = attrs.message ?? "";
    const message = truncate(rawMessage, 200);

    return {
      timestamp: formatTimestamp(attrs.timestamp ?? attrs.date ?? ""),
      source: String(source),
      message,
      error_kind: String(errorKind),
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Find top source for hints
  const sourceCounts = new Map<string, number>();
  for (const row of rows) {
    const src = row.source || "unknown";
    sourceCounts.set(src, (sourceCounts.get(src) ?? 0) + 1);
  }

  let topSource = "unknown";
  let topSourceCount = 0;
  for (const [src, count] of sourceCounts.entries()) {
    if (count > topSourceCount) {
      topSource = src;
      topSourceCount = count;
    }
  }

  // Build CSV
  const headers: (keyof LogErrorRow)[] = ["timestamp", "source", "message", "error_kind"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} error/critical logs in ${params.timeframe}`
    : `Found ${rows.length} error/critical logs in ${params.timeframe}`);
  if (topSourceCount > 0) {
    hints.push(`Top source: ${topSource} (${topSourceCount} logs)`);
  }

  // Assemble output
  const header = `# log_errors response (${detail} mode)\n\n## Error Logs (${service}, last ${params.timeframe}, ${env})\n\n`;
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