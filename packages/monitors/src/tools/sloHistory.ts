// Monitors Tool — slo_history (PRO tier)
// Retrieves historical SLO performance via getSLOHistory API
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SloHistoryParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { SLO_TIMEFRAME_MS } from "./helpers.js";
import type { SloTimeframe } from "./helpers.js";

interface SloGroup {
  name?: string;
  sli_value?: number;
  target?: number;
  [key: string]: unknown;
}

export const sloHistoryHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as SloHistoryParams;
  const detail = params.detail as DetailLevel;
  const now = Date.now();
  const windowMs = SLO_TIMEFRAME_MS[params.timeframe as SloTimeframe];
  const from = now - windowMs;
  const to = now;

  const raw = (await ctx.provider.getSLOHistory(params.slo_id, from, to)) as {
    data?: {
      overall?: { name?: string; sli_value?: number; target?: number };
      groups?: SloGroup[];
      from_ts?: number;
      to_ts?: number;
      thresholds?: Record<string, { target?: number }>;
      [key: string]: unknown;
    };
  };

  if (!raw.data) {
    throw noDataError(`SLO ${params.slo_id} history`, params.timeframe);
  }

  const overall = raw.data.overall ?? {};
  const groups = raw.data.groups ?? [];

  // Extract target from thresholds if not on overall
  let target = overall.target;
  if (target == null && raw.data.thresholds) {
    const tfThreshold = raw.data.thresholds[params.timeframe];
    target = tfThreshold?.target;
  }

  // Build YAML data
  const yamlData: Record<string, unknown> = {
    overall: {
      sli_value: overall.sli_value != null ? Math.round(overall.sli_value * 100) / 100 : "unknown",
      target: target != null ? target : "unknown",
    },
    groups: groups.map((g) => ({
      name: g.name ?? "unknown",
      sli_value: g.sli_value != null ? Math.round(g.sli_value * 100) / 100 : "unknown",
      target: g.target ?? target ?? "unknown",
    })),
    from_ts: raw.data.from_ts ?? "",
    to_ts: raw.data.to_ts ?? "",
  };

  const yaml = formatYAML(yamlData);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`SLO history for ${params.timeframe}`);

  // Find minimum SLI across groups
  const sliValues = groups
    .map((g) => g.sli_value)
    .filter((v): v is number => v != null && !isNaN(v));
  if (sliValues.length > 0) {
    const minSli = Math.min(...sliValues);
    const minGroup = groups.find((g) => g.sli_value === minSli);
    hints.push(`Min SLI: ${Math.round(minSli * 100) / 100}%${minGroup?.name ? ` (${minGroup.name})` : ""}`);
  }

  if (groups.length > 0) {
    hints.push(`${groups.length} groups tracked`);
  }

  // Assemble output
  const header = `# slo_history response (${detail} mode)\n\n## SLO ${params.slo_id} History (${params.timeframe})\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + yaml + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, 1, 1, 0);

  return { content, hints, pagination };
};
