// Monitors Tool — slo_deletability (PRO tier)
// Checks SLO delete safety via checkCanDeleteSLO API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SloDeletabilityParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface SloDeletabilityRow {
  slo_id: string;
  can_delete: string;
  blocking_reason: string;
}

export const sloDeletabilityHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as SloDeletabilityParams;
  const detail = params.detail as DetailLevel;

  // checkCanDeleteSLO takes a comma-separated string of IDs
  const idsString = params.slo_ids.join(",");
  const raw = (await ctx.provider.checkCanDeleteSLO(idsString)) as {
    data?: {
      ok?: string[];
      errors?: Record<string, string[]>;
    };
  };

  const okIds = new Set(raw.data?.ok ?? []);
  const errors = raw.data?.errors ?? {};

  // Build a row for each requested SLO ID
  const rows: SloDeletabilityRow[] = params.slo_ids.map((id) => {
    if (okIds.has(id)) {
      return { slo_id: id, can_delete: "true", blocking_reason: "" };
    }
    const reasons = errors[id] ?? [];
    return {
      slo_id: id,
      can_delete: "false",
      blocking_reason: reasons.join("; ") || "unknown dependency",
    };
  });

  // Build CSV
  const headers: (keyof SloDeletabilityRow)[] = ["slo_id", "can_delete", "blocking_reason"];
  const csv = formatCSV(headers, rows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const deletableCount = rows.filter((r) => r.can_delete === "true").length;
  const blockedCount = rows.length - deletableCount;
  const hints: string[] = [];
  hints.push(`${deletableCount} SLOs deletable, ${blockedCount} blocked`);

  // Assemble output
  const header = `# slo_deletability response (${detail} mode)\n\n## SLO Deletability\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, rows.length, 0);

  return { content, hints, pagination };
};
