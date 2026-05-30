// APM Tool 11 — slow_db_queries (PRO tier)
// Finds slow SQL/DB spans via searchSpansAdvanced
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SlowDbQueriesParams } from "../manifest.js";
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

interface DbQueryRow {
  trace_id: string;
  db_type: string;
  query_summary: string;
  duration_ms: string;
  timestamp: string;
}

export const slowDbQueriesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as SlowDbQueriesParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = now - windowMs;
  const to = now;
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";

  // Build query with span type filter for DB/SQL spans
  const queryParts: string[] = [`service:${escapeQueryValue(service)}`, `env:${escapeQueryValue(env)}`, `@span.type:sql`];

  // If min_duration_ms is provided, use ms suffix (standardized with traceSearch)
  if (params.min_duration_ms !== undefined && params.min_duration_ms > 0) {
    queryParts.push(`@duration:>${params.min_duration_ms}ms`);
  }

  const query = queryParts.join(" ");

  // Search for DB spans
  const raw = (await ctx.provider.searchSpansAdvanced({
    filter: {
      query,
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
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
        type?: string;
        meta?: Record<string, string>;
      };
    }>;
  };

  const spans = raw.data ?? [];

  // EDGE: No data
  if (spans.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build rows
  const allRows: DbQueryRow[] = spans.map((span) => {
    const attrs = span.attributes ?? {};
    const meta = attrs.meta ?? {};
    const durationNs = attrs.duration ?? 0;
    const durationMs = durationNs / 1_000_000;

    // Extract db_type from meta
    const dbType = meta["db.type"] ?? meta["db.system"] ?? "unknown";

    // Extract query summary from resource, truncate and sanitize
    const rawResource = attrs.resource_name ?? attrs.resource ?? "unknown";
    const querySummary = sanitizeQuery(rawResource, 100);

    return {
      trace_id: attrs.trace_id ?? "unknown",
      db_type: dbType,
      query_summary: querySummary,
      duration_ms: durationMs.toFixed(1),
      timestamp: attrs.timestamp ?? attrs.start ?? "",
    };
  });

  // Sort by duration descending (slowest first)
  allRows.sort((a, b) => parseFloat(b.duration_ms) - parseFloat(a.duration_ms));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = allRows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof DbQueryRow)[] = ["trace_id", "db_type", "query_summary", "duration_ms", "timestamp"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  hints.push(`${allRows.length} slow DB query(ies) found`);

  if (shownRows.length > 0) {
    const slowest = shownRows[0]!;
    hints.push(`Slowest: ${slowest.duration_ms}ms on ${slowest.db_type}`);
  }

  // Count by db_type
  const dbTypeCounts = new Map<string, number>();
  for (const row of allRows) {
    dbTypeCounts.set(row.db_type, (dbTypeCounts.get(row.db_type) ?? 0) + 1);
  }
  if (dbTypeCounts.size > 1) {
    const breakdown = [...dbTypeCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([type, count]) => `${type}: ${count}`)
      .join(", ");
    hints.push(`By DB type: ${breakdown}`);
  }

  if (params.min_duration_ms !== undefined && params.min_duration_ms > 0) {
    hints.push(`Duration filter: >${params.min_duration_ms}ms`);
  }

  // Assemble output
  const header = `# slow_db_queries response (${detail} mode)\n\n## Slow DB Queries (${service}, last ${params.timeframe}, ${env})\n\n`;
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

// --- Helpers ---

/**
 * Sanitize and truncate a query string for display.
 * Removes newlines, collapses whitespace, and truncates to maxLen.
 */
function sanitizeQuery(raw: string, maxLen: number): string {
  // Replace newlines and tabs with spaces, collapse multiple spaces
  let sanitized = raw.replace(/[\n\r\t]+/g, " ").replace(/\s{2,}/g, " ").trim();

  if (sanitized.length > maxLen) {
    sanitized = sanitized.slice(0, maxLen - 3) + "...";
  }

  return sanitized;
}
