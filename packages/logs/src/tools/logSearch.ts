// Logs Tool — log_search (FREE tier)
// Searches logs via searchLogsAdvanced POST API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogSearchParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue, TIMEFRAME_MS, truncate, formatTimestamp } from "./queryHelpers.js";

interface LogRow {
  timestamp: string;
  service: string;
  source: string;
  status: string;
  message: string;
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
    [key: string]: unknown;
  };
}

interface LogEntry {
  id?: string;
  type?: string;
  attributes?: LogAttributes;
}

export const logSearchHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogSearchParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe]!;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = params.detail as DetailLevel;
  const limit = params.limit;

  const env = params.environment;

  // Build query string with optional filters
  const queryParts: string[] = [params.query, `env:${escapeQueryValue(env)}`];
  if (params.service) queryParts.push(`service:${escapeQueryValue(params.service)}`);
  if (params.source) queryParts.push(`source:${escapeQueryValue(params.source)}`);
  if (params.status) queryParts.push(`status:${escapeQueryValue(params.status)}`);
  const query = queryParts.join(" ");

  // Call searchLogsAdvanced (POST)
  const raw = (await ctx.provider.searchLogsAdvanced({
    filter: {
      query,
      from,
      to,
    },
    sort: "-timestamp",
    page: { limit },
  })) as { data?: LogEntry[] };

  const logs = raw.data ?? [];

  // EDGE-TS-001: No data
  if (logs.length === 0) {
    throw noDataError(params.service ?? "all", params.timeframe);
  }

  // Build rows
  const rows: LogRow[] = logs.filter(Boolean).map((log) => {
    const attrs = log.attributes ?? {};
    const nestedAttrs = attrs.attributes ?? {};

    // Extract source from nested attributes or tags
    let source = nestedAttrs.source ?? "";
    if (!source && attrs.tags) {
      const sourceTag = attrs.tags.find((t) => t.startsWith("source:"));
      if (sourceTag) source = sourceTag.slice("source:".length);
    }

    return {
      timestamp: formatTimestamp(attrs.timestamp ?? attrs.date ?? ""),
      service: attrs.service ?? "",
      source: String(source),
      status: attrs.status ?? "",
      message: truncate(attrs.message ?? "", 200),
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Compute stats for hints
  const errorCount = rows.filter((r) => r.status === "error" || r.status === "critical").length;
  const warnCount = rows.filter((r) => r.status === "warn").length;

  // Build CSV
  const headers: (keyof LogRow)[] = ["timestamp", "service", "source", "status", "message"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} logs matching query`
    : `Found ${rows.length} logs matching query`);
  if (errorCount > 0 || warnCount > 0) {
    hints.push(`${errorCount} errors, ${warnCount} warnings`);
  }

  // Assemble output
  const header = `# log_search response (${detail} mode)\n\n## Logs (last ${params.timeframe}, ${env})\n\n`;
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