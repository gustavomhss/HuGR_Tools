// Logs Tool — log_user_restrictions (PRO tier)
// Lists restriction queries applying to a specific user via getLogUserRestrictionQueries
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogUserRestrictionsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface LogUserRestrictionRow {
  restriction_query_id: string;
  restriction_query: string;
}

export const logUserRestrictionsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogUserRestrictionsParams;
  const detail = params.detail as DetailLevel;

  // Fetch restriction queries for the specified user
  const raw = (await ctx.provider.getLogUserRestrictionQueries(params.user_id)) as {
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

  const restrictions = raw.data ?? [];

  // Build rows
  const rows: LogUserRestrictionRow[] = restrictions.map((rq) => ({
    restriction_query_id: rq.id ?? "unknown",
    restriction_query: rq.attributes?.restriction_query ?? "",
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogUserRestrictionRow)[] = ["restriction_query_id", "restriction_query"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} restriction queries apply to user`
    : `${rows.length} restriction queries apply to user`);

  // Assemble output
  const header = `# log_user_restrictions response (${detail} mode)\n\n## Log User Restrictions\n\n`;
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
