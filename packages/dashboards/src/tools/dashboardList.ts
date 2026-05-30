// Dashboards Tool — dashboard_list (FREE tier)
// Lists dashboards via listDashboards API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardListParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp, truncate } from "./helpers.js";

interface DashboardRow {
  id: string;
  title: string;
  layout_type: string;
  author: string;
  created_at: string;
  modified_at: string;
}

export const dashboardListHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardListParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.listDashboards({ count: params.count, start: params.start })) as {
    dashboards?: Array<{
      id?: string;
      title?: string;
      layout_type?: string;
      author_handle?: string;
      created_at?: string;
      modified_at?: string;
    }>;
  };

  const dashboards = raw.dashboards ?? [];

  if (dashboards.length === 0) {
    throw noDataError("dashboards", "current");
  }

  const rows: DashboardRow[] = dashboards.map((d) => ({
    id: d.id ?? "",
    title: truncate(d.title ?? "untitled", 80),
    layout_type: d.layout_type ?? "unknown",
    author: d.author_handle ?? "unknown",
    created_at: d.created_at ? formatTimestamp(d.created_at) : "",
    modified_at: d.modified_at ? formatTimestamp(d.modified_at) : "",
  }));

  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  const headers: (keyof DashboardRow)[] = ["id", "title", "layout_type", "author", "created_at", "modified_at"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} dashboards`
    : `${rows.length} dashboards listed`);

  // Layout breakdown
  const layoutCounts = new Map<string, number>();
  for (const row of rows) {
    layoutCounts.set(row.layout_type, (layoutCounts.get(row.layout_type) ?? 0) + 1);
  }
  const layoutParts = [...layoutCounts.entries()].map(([l, c]) => `${c} ${l}`);
  if (layoutParts.length > 0) {
    hints.push(`Layout: ${layoutParts.join(", ")}`);
  }

  // Assemble output
  const header = `# dashboard_list response (${detail} mode)\n\n## Dashboards\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
