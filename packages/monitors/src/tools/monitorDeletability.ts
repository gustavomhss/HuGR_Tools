// Monitors Tool — monitor_deletability (PRO tier)
// Checks monitor delete safety via checkCanDeleteMonitor API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { MonitorDeletabilityParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface DeletabilityRow {
  monitor_id: string;
  can_delete: string;
  blocking_reason: string;
}

export const monitorDeletabilityHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as MonitorDeletabilityParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.checkCanDeleteMonitor(params.monitor_ids)) as {
    data?: {
      ok?: number[];
      errors?: Record<string, string[]>;
    };
  };

  const okIds = new Set(raw.data?.ok ?? []);
  const errors = raw.data?.errors ?? {};

  // Build a row for each requested monitor ID
  const rows: DeletabilityRow[] = params.monitor_ids.map((id) => {
    if (okIds.has(id)) {
      return { monitor_id: String(id), can_delete: "true", blocking_reason: "" };
    }
    const reasons = errors[String(id)] ?? [];
    return {
      monitor_id: String(id),
      can_delete: "false",
      blocking_reason: reasons.join("; ") || "unknown dependency",
    };
  });

  // Build CSV
  const headers: (keyof DeletabilityRow)[] = ["monitor_id", "can_delete", "blocking_reason"];
  const csv = formatCSV(headers, rows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const deletableCount = rows.filter((r) => r.can_delete === "true").length;
  const blockedCount = rows.length - deletableCount;
  const hints: string[] = [];
  hints.push(`${deletableCount} monitors deletable, ${blockedCount} blocked`);

  // Assemble output
  const header = `# monitor_deletability response (${detail} mode)\n\n## Monitor Deletability\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, rows.length, 0);

  return { content, hints, pagination };
};
