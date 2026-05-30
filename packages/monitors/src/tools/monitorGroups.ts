// Monitors Tool — monitor_groups (FREE tier)
// Searches monitor group status via searchMonitorGroups API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { MonitorGroupsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp } from "./helpers.js";

interface MonitorGroupRow {
  monitor_id: string;
  monitor_name: string;
  group: string;
  status: string;
  last_triggered_ts: string;
}

export const monitorGroupsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MonitorGroupsParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.searchMonitorGroups(
    params.query,
    undefined,
    params.limit,
  )) as { groups?: Array<{
    monitor_id?: number;
    monitor_name?: string;
    group?: string;
    name?: string;
    status?: string;
    last_triggered_ts?: number;
  }> };

  const groups = raw.groups ?? [];

  if (groups.length === 0) {
    throw noDataError("monitor groups", "current");
  }

  // Build rows
  const rows: MonitorGroupRow[] = groups.map((g) => ({
    monitor_id: String(g.monitor_id ?? ""),
    monitor_name: g.monitor_name ?? "unnamed",
    group: g.group ?? g.name ?? "unknown",
    status: g.status ?? "unknown",
    last_triggered_ts: g.last_triggered_ts ? formatTimestamp(g.last_triggered_ts) : "",
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof MonitorGroupRow)[] = ["monitor_id", "monitor_name", "group", "status", "last_triggered_ts"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} monitor groups`
    : `Found ${rows.length} monitor groups`);

  const alertCount = rows.filter((r) => r.status.toLowerCase() === "alert").length;
  if (alertCount > 0) {
    hints.push(`${alertCount} in alert state`);
  }

  // Assemble output
  const header = `# monitor_groups response (${detail} mode)\n\n## Monitor Groups\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
