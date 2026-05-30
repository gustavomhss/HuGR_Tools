// Monitors Tool — monitor_notification_rules (PRO tier)
// Lists notification rules via listMonitorNotificationRules API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { MonitorNotificationRulesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp } from "./helpers.js";

interface NotificationRuleRow {
  id: string;
  name: string;
  filter: string;
  recipients: string;
  created: string;
}

export const monitorNotificationRulesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MonitorNotificationRulesParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.listMonitorNotificationRules()) as {
    data?: Array<{
      id?: string;
      type?: string;
      attributes?: {
        name?: string;
        filter?: { tags?: string[] };
        recipients?: string[];
        created_at?: string;
        [key: string]: unknown;
      };
    }>;
  };

  const rules = raw.data ?? [];

  // Build rows
  const rows: NotificationRuleRow[] = rules.map((r) => ({
    id: r.id ?? "",
    name: r.attributes?.name ?? "unnamed",
    filter: (r.attributes?.filter?.tags ?? []).join("; "),
    recipients: (r.attributes?.recipients ?? []).join("; "),
    created: r.attributes?.created_at ? formatTimestamp(r.attributes.created_at) : "",
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof NotificationRuleRow)[] = ["id", "name", "filter", "recipients", "created"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} notification rules configured`
    : `${rows.length} notification rules configured`);

  // Assemble output
  const header = `# monitor_notification_rules response (${detail} mode)\n\n## Monitor Notification Rules\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
