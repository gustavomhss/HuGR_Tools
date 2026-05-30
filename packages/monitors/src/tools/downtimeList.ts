// Monitors Tool — downtime_list (PRO tier)
// Lists downtimes via listDowntimes API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DowntimeListParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp, truncate } from "./helpers.js";

interface DowntimeRow {
  id: string;
  scope: string;
  message: string;
  start: string;
  end: string;
  active: string;
  creator: string;
}

interface DowntimeEntry {
  id?: string;
  type?: string;
  attributes?: {
    scope?: string;
    message?: string;
    schedule?: { start?: string; end?: string };
    status?: string;
    created_at?: string;
    monitor_identifier?: { monitor_tags?: string[] };
    [key: string]: unknown;
  };
  relationships?: {
    created_by?: { data?: { id?: string } };
  };
}

export const downtimeListHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DowntimeListParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.listDowntimes(params.current_only)) as {
    data?: DowntimeEntry[];
  };

  const downtimes = raw.data ?? [];

  // Build rows
  const rows: DowntimeRow[] = downtimes.map((d) => {
    const attrs = d.attributes ?? {};
    const isActive = attrs.status === "active";

    return {
      id: d.id ?? "",
      scope: attrs.scope ?? ((attrs.monitor_identifier?.monitor_tags ?? []).join("; ") || "*"),
      message: truncate(attrs.message ?? "", 100),
      start: attrs.schedule?.start ? formatTimestamp(attrs.schedule.start) : "",
      end: attrs.schedule?.end ? formatTimestamp(attrs.schedule.end) : "",
      active: String(isActive),
      creator: d.relationships?.created_by?.data?.id ?? "unknown",
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof DowntimeRow)[] = ["id", "scope", "message", "start", "end", "active", "creator"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} downtimes`
    : `${rows.length} downtimes listed`);

  const activeCount = rows.filter((r) => r.active === "true").length;
  if (activeCount > 0) {
    hints.push(`${activeCount} currently active`);
  }

  // Assemble output
  const header = `# downtime_list response (${detail} mode)\n\n## Downtimes\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
