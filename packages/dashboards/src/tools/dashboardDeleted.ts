// Dashboards Tool — dashboard_deleted (PRO tier)
// Lists deleted dashboards via listDashboards({ filterDeleted: true }) API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardDeletedParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp, truncate } from "./helpers.js";

interface DeletedRow {
  id: string;
  title: string;
  author: string;
  created_at: string;
  modified_at: string;
}

export const dashboardDeletedHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardDeletedParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.listDashboards({
    filterDeleted: true,
    count: params.count,
    start: params.start,
  })) as {
    dashboards?: Array<{
      id?: string;
      title?: string;
      author_handle?: string;
      created_at?: string;
      modified_at?: string;
    }>;
  };

  const dashboards = raw.dashboards ?? [];

  const rows: DeletedRow[] = dashboards.map((d) => ({
    id: d.id ?? "",
    title: truncate(d.title ?? "untitled", 80),
    author: d.author_handle ?? "unknown",
    created_at: d.created_at ? formatTimestamp(d.created_at) : "",
    modified_at: d.modified_at ? formatTimestamp(d.modified_at) : "",
  }));

  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  const headers: (keyof DeletedRow)[] = ["id", "title", "author", "created_at", "modified_at"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} deleted dashboards`
    : `${rows.length} deleted dashboards listed`);

  // Assemble output
  const header = `# dashboard_deleted response (${detail} mode)\n\n## Deleted Dashboards\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
