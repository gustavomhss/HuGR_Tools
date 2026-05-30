// Logs Tool — log_indexes (PRO tier)
// Lists configured log indexes with order via getLogIndexOrder + listLogIndexes
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogIndexesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface LogIndexRow {
  name: string;
  filter_query: string;
  retention_days: string;
  daily_limit: string;
  daily_usage: string;
  is_rate_limited: string;
  order: string;
}

export const logIndexesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogIndexesParams;
  const detail = params.detail as DetailLevel;

  // Fetch index order and index list in parallel
  const [orderRaw, indexesRaw] = await Promise.all([
    ctx.provider.getLogIndexOrder() as Promise<{
      index_names?: string[];
    }>,
    ctx.provider.listLogIndexes() as Promise<{
      indexes?: Array<{
        name?: string;
        filter?: { query?: string };
        num_retention_days?: number;
        num_flex_logs_retention_days?: number;
        daily_limit?: number;
        daily_usage?: number;
        is_rate_limited?: boolean;
      }>;
    }>,
  ]);

  const indexNames = orderRaw.index_names ?? [];
  const indexes = indexesRaw.indexes ?? [];

  // Build order lookup (1-based position)
  const orderMap = new Map<string, number>();
  indexNames.forEach((name, i) => {
    orderMap.set(name, i + 1);
  });

  // Build rows
  const rows: LogIndexRow[] = indexes.map((idx) => {
    const name = idx.name ?? "unknown";
    const retentionDays = idx.num_retention_days ?? idx.num_flex_logs_retention_days ?? "";
    const order = orderMap.has(name) ? String(orderMap.get(name)) : "unordered";

    return {
      name,
      filter_query: idx.filter?.query ?? "",
      retention_days: String(retentionDays),
      daily_limit: idx.daily_limit != null ? String(idx.daily_limit) : "",
      daily_usage: idx.daily_usage != null ? String(idx.daily_usage) : "",
      is_rate_limited: String(idx.is_rate_limited ?? false),
      order,
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogIndexRow)[] = [
    "name", "filter_query", "retention_days", "daily_limit", "daily_usage", "is_rate_limited", "order",
  ];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} indexes configured`
    : `${rows.length} indexes configured`);

  // Find max retention days
  const retentionValues = rows
    .map((r) => Number(r.retention_days))
    .filter((v) => !isNaN(v) && v > 0);
  if (retentionValues.length > 0) {
    const maxRetention = Math.max(...retentionValues);
    hints.push(`Max retention: ${maxRetention} days`);
  }

  // Assemble output
  const header = `# log_indexes response (${detail} mode)\n\n## Log Indexes\n\n`;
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
