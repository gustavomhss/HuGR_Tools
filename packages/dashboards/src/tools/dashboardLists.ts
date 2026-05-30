// Dashboards Tool — dashboard_lists (PRO tier)
// Lists dashboard list objects via listDashboardLists API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardListsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp, truncate } from "./helpers.js";

interface ListRow {
  id: string;
  name: string;
  dashboard_count: string;
  author: string;
  created: string;
  modified: string;
}

export const dashboardListsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardListsParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.listDashboardLists()) as {
    dashboard_lists?: Array<{
      id?: number;
      name?: string;
      dashboard_count?: number;
      author?: { handle?: string; name?: string };
      created?: string;
      modified?: string;
    }>;
  };

  const lists = raw.dashboard_lists ?? [];

  const rows: ListRow[] = lists.map((l) => ({
    id: String(l.id ?? ""),
    name: truncate(l.name ?? "unnamed", 80),
    dashboard_count: String(l.dashboard_count ?? 0),
    author: l.author?.handle ?? l.author?.name ?? "unknown",
    created: l.created ? formatTimestamp(l.created) : "",
    modified: l.modified ? formatTimestamp(l.modified) : "",
  }));

  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  const headers: (keyof ListRow)[] = ["id", "name", "dashboard_count", "author", "created", "modified"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} dashboard lists`
    : `${rows.length} dashboard lists configured`);

  // Assemble output
  const header = `# dashboard_lists response (${detail} mode)\n\n## Dashboard Lists\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
