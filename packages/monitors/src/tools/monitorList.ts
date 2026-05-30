// Monitors Tool — monitor_list (FREE tier)
// Searches monitors by query/tags via searchMonitors API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { MonitorListParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { truncate } from "./helpers.js";

interface MonitorRow {
  id: string;
  name: string;
  type: string;
  status: string;
  tags: string;
  creator: string;
  modified: string;
}

export const monitorListHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MonitorListParams;
  const detail = params.detail as DetailLevel;

  // Build query — combine query and tags if both provided
  const queryParts: string[] = [];
  if (params.query) queryParts.push(params.query);
  if (params.tags) queryParts.push(`tag:"${params.tags}"`);
  const query = queryParts.length > 0 ? queryParts.join(" ") : undefined;

  const raw = (await ctx.provider.searchMonitors(
    query,
    params.page,
    params.limit,
  )) as { monitors?: Array<{
    id?: number;
    name?: string;
    type?: string;
    overall_state?: string;
    status?: string;
    tags?: string[];
    creator?: { email?: string };
    modified?: string;
  }> };

  const monitors = raw.monitors ?? [];

  if (monitors.length === 0) {
    throw noDataError("monitors", "current");
  }

  // Build rows
  const rows: MonitorRow[] = monitors.map((m) => ({
    id: String(m.id ?? ""),
    name: truncate(m.name ?? "unnamed", 80),
    type: m.type ?? "unknown",
    status: m.overall_state ?? m.status ?? "unknown",
    tags: (m.tags ?? []).join("; "),
    creator: m.creator?.email ?? "unknown",
    modified: m.modified ?? "",
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof MonitorRow)[] = ["id", "name", "type", "status", "tags", "creator", "modified"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} monitors`
    : `Found ${rows.length} monitors`);

  const statusCounts = new Map<string, number>();
  for (const row of rows) {
    statusCounts.set(row.status, (statusCounts.get(row.status) ?? 0) + 1);
  }
  const statusParts = [...statusCounts.entries()].map(([s, c]) => `${c} ${s}`);
  if (statusParts.length > 0) {
    hints.push(`Status breakdown: ${statusParts.join(", ")}`);
  }

  // Assemble output
  const header = `# monitor_list response (${detail} mode)\n\n## Monitors\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
