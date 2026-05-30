// Monitors Tool — monitor_templates (PRO tier)
// Lists monitor templates via listMonitorTemplates API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { MonitorTemplatesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp } from "./helpers.js";

interface MonitorTemplateRow {
  id: string;
  name: string;
  type: string;
  created_by: string;
  created_at: string;
}

export const monitorTemplatesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MonitorTemplatesParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.listMonitorTemplates()) as {
    data?: Array<{
      id?: string;
      type?: string;
      attributes?: {
        name?: string;
        monitor_type?: string;
        created_by?: string;
        created_at?: string;
        [key: string]: unknown;
      };
    }>;
  };

  const templates = raw.data ?? [];

  // Build rows
  const rows: MonitorTemplateRow[] = templates.map((t) => ({
    id: t.id ?? "",
    name: t.attributes?.name ?? "unnamed",
    type: t.attributes?.monitor_type ?? t.type ?? "unknown",
    created_by: t.attributes?.created_by ?? "unknown",
    created_at: t.attributes?.created_at ? formatTimestamp(t.attributes.created_at) : "",
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof MonitorTemplateRow)[] = ["id", "name", "type", "created_by", "created_at"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} monitor templates available`
    : `${rows.length} monitor templates available`);

  // Assemble output
  const header = `# monitor_templates response (${detail} mode)\n\n## Monitor Templates\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
