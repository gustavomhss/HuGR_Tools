// Dashboards Tool — dashboard_widgets (FREE tier)
// Extracts and flattens widgets from a dashboard via getDashboard API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardWidgetsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { truncate } from "./helpers.js";

interface WidgetRow {
  widget_id: string;
  type: string;
  title: string;
  query: string;
}

interface RawWidget {
  id?: string | number;
  definition?: {
    type?: string;
    title?: string;
    widgets?: RawWidget[];
    requests?: Array<{ q?: string }>;
    query?: string;
    slo_id?: string;
    alert_id?: string;
  };
}

function extractQuery(def: RawWidget["definition"]): string {
  if (!def) return "";
  const t = def.type ?? "";

  // Widgets with standard requests[].q
  if (def.requests && def.requests.length > 0) {
    const queries = def.requests.map((r) => r.q ?? "").filter((q) => q !== "");
    return queries.join(" | ");
  }

  // log_stream uses definition.query
  if (t === "log_stream" && def.query) return def.query;

  // SLO widget uses slo_id
  if (t === "slo" && def.slo_id) return def.slo_id;

  // Alert widgets use alert_id
  if ((t === "alert_graph" || t === "alert_value") && def.alert_id) return def.alert_id;

  return "";
}

function flattenWidgets(widgets: RawWidget[], parentId: string, depth: number): WidgetRow[] {
  const rows: WidgetRow[] = [];

  for (let i = 0; i < widgets.length; i++) {
    const w = widgets[i];
    if (!w) continue;
    const wId = parentId
      ? `${parentId}.${i}`
      : String(w.id ?? i);
    const def = w.definition;
    const wType = def?.type ?? "unknown";

    if (wType === "group" && def?.widgets && depth < 3) {
      // Recurse into group children
      rows.push(...flattenWidgets(def.widgets, wId, depth + 1));
    } else if (wType === "group" && depth >= 3) {
      // Max depth — emit as collapsed group
      rows.push({
        widget_id: wId,
        type: "group (nested)",
        title: truncate(def?.title ?? "", 80),
        query: "",
      });
    } else {
      rows.push({
        widget_id: wId,
        type: wType,
        title: truncate(def?.title ?? "", 80),
        query: truncate(extractQuery(def), 200),
      });
    }
  }

  return rows;
}

export const dashboardWidgetsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardWidgetsParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getDashboard(params.dashboard_id)) as {
    id?: string;
    widgets?: RawWidget[];
  };

  // Sentinel check — dashboard must exist
  if (!raw.id) {
    throw noDataError(`dashboard ${params.dashboard_id}`, "current");
  }

  const widgets = raw.widgets ?? [];
  const rows = flattenWidgets(widgets, "", 0);

  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  const headers: (keyof WidgetRow)[] = ["widget_id", "type", "title", "query"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} widgets`
    : `${rows.length} widgets in dashboard`);

  // Type breakdown
  const typeCounts = new Map<string, number>();
  for (const row of rows) {
    typeCounts.set(row.type, (typeCounts.get(row.type) ?? 0) + 1);
  }
  const typeParts = [...typeCounts.entries()].map(([t, c]) => `${c} ${t}`);
  if (typeParts.length > 0) {
    hints.push(`Widget types: ${typeParts.join(", ")}`);
  }

  // Assemble output
  const header = `# dashboard_widgets response (${detail} mode)\n\n## Widgets\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
