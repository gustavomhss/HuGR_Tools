// Dashboards Tool — dashboard_list_items (PRO tier)
// Lists dashboards in a specific list via getDashboardListItems API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardListItemsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp, truncate } from "./helpers.js";

interface ItemRow {
  id: string;
  title: string;
  type: string;
  author: string;
  is_shared: string;
  is_favorite: string;
  modified: string;
}

export const dashboardListItemsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardListItemsParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getDashboardListItems(params.list_id)) as {
    dashboards?: Array<{
      id?: string;
      title?: string;
      type?: string;
      author?: { handle?: string };
      is_shared?: boolean;
      is_favorite?: boolean;
      modified?: string;
    }>;
  };

  const items = raw.dashboards ?? [];

  const rows: ItemRow[] = items.map((d) => ({
    id: d.id ?? "",
    title: truncate(d.title ?? "untitled", 80),
    type: d.type ?? "unknown",
    author: d.author?.handle ?? "unknown",
    is_shared: String(d.is_shared ?? false),
    is_favorite: String(d.is_favorite ?? false),
    modified: d.modified ? formatTimestamp(d.modified) : "",
  }));

  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  const headers: (keyof ItemRow)[] = ["id", "title", "type", "author", "is_shared", "is_favorite", "modified"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} dashboards in list`
    : `${rows.length} dashboards in list`);

  const sharedCount = items.filter((d) => d.is_shared === true).length;
  if (sharedCount > 0) {
    hints.push(`${sharedCount} dashboards shared`);
  }

  // Assemble output
  const header = `# dashboard_list_items response (${detail} mode)\n\n## List Items\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
