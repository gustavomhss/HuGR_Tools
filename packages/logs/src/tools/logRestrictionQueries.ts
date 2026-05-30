// Logs Tool — log_restriction_queries (PRO tier)
// Lists configured log restriction queries via listLogRestrictionQueries
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogRestrictionQueriesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface LogRestrictionQueryRow {
  id: string;
  restriction_query: string;
  created_at: string;
}

export const logRestrictionQueriesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogRestrictionQueriesParams;
  const detail = params.detail as DetailLevel;

  // Fetch all restriction queries
  const raw = (await ctx.provider.listLogRestrictionQueries()) as {
    data?: Array<{
      id?: string;
      type?: string;
      attributes?: {
        restriction_query?: string;
        created_at?: string;
        [key: string]: unknown;
      };
    }>;
  };

  const queries = raw.data ?? [];

  // Build rows
  const rows: LogRestrictionQueryRow[] = queries.map((rq) => ({
    id: rq.id ?? "unknown",
    restriction_query: rq.attributes?.restriction_query ?? "",
    created_at: rq.attributes?.created_at ?? "",
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogRestrictionQueryRow)[] = ["id", "restriction_query", "created_at"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} restriction queries configured`
    : `${rows.length} restriction queries configured`);

  // Assemble output
  const header = `# log_restriction_queries response (${detail} mode)\n\n## Log Restriction Queries\n\n`;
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
