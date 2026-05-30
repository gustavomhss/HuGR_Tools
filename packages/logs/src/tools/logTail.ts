// Logs Tool — log_tail (FREE tier)
// Tails recent logs for a service (always 5-minute window)
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogTailParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue, truncate, formatTimestamp } from "./queryHelpers.js";

const TAIL_WINDOW_MS = 5 * 60_000; // Always 5 minutes

interface LogTailRow {
  timestamp: string;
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

export const logTailHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogTailParams;
  const now = Date.now();
  const from = new Date(now - TAIL_WINDOW_MS).toISOString();
  const to = new Date(now).toISOString();
  const detail = params.detail as DetailLevel;
  const service = params.service;
  const env = params.environment;
  const limit = params.limit;

  // Build query — include environment
  const queryParts: string[] = [`service:${escapeQueryValue(service)}`, `env:${escapeQueryValue(env)}`];
  if (params.source) queryParts.push(`source:${escapeQueryValue(params.source)}`);
  const query = queryParts.join(" ");

  // Call searchLogsAdvanced (POST) — always 5-minute window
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
    throw noDataError(service, "5m");
  }

  // Build rows
  const rows: LogTailRow[] = logs.filter(Boolean).map((log) => {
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
      source: String(source),
      status: attrs.status ?? "",
      message: truncate(attrs.message ?? "", 200),
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogTailRow)[] = ["timestamp", "source", "status", "message"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} logs for ${service}`
    : `Found ${rows.length} logs for ${service}`);
  if (shownRows.length > 0) {
    hints.push(`Most recent: ${shownRows[0]!.timestamp}`);
  }

  // Assemble output
  const header = `# log_tail response (${detail} mode)\n\n## Recent Logs (${service}, last 5m, ${env})\n\n`;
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