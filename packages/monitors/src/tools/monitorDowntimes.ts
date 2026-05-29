// Monitors Tool — monitor_downtimes (PRO tier)
// Lists downtimes for a specific monitor via getMonitorDowntimes API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { MonitorDowntimesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp } from "./helpers.js";

interface MonitorDowntimeRow {
  downtime_id: string;
  scope: string;
  start: string;
  end: string;
  active: string;
}

export const monitorDowntimesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MonitorDowntimesParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getMonitorDowntimes(params.monitor_id)) as {
    data?: Array<{
      id?: string;
      attributes?: {
        scope?: string;
        schedule?: { start?: string; end?: string };
        status?: string;
        monitor_identifier?: { monitor_tags?: string[] };
        [key: string]: unknown;
      };
    }>;
  };

  const downtimes = raw.data ?? [];

  // Build rows
  const rows: MonitorDowntimeRow[] = downtimes.map((d) => {
    const attrs = d.attributes ?? {};
    return {
      downtime_id: d.id ?? "",
      scope: attrs.scope ?? ((attrs.monitor_identifier?.monitor_tags ?? []).join("; ") || "*"),
      start: attrs.schedule?.start ? formatTimestamp(attrs.schedule.start) : "",
      end: attrs.schedule?.end ? formatTimestamp(attrs.schedule.end) : "",
      active: String(attrs.status === "active"),
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof MonitorDowntimeRow)[] = ["downtime_id", "scope", "start", "end", "active"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} downtimes for monitor #${params.monitor_id}`
    : `${rows.length} downtimes for monitor #${params.monitor_id}`);

  // Assemble output
  const header = `# monitor_downtimes response (${detail} mode)\n\n## Monitor #${params.monitor_id} Downtimes\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
