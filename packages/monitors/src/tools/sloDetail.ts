// Monitors Tool — slo_detail (PRO tier)
// Retrieves SLO definition + status via getSLO + getSLOStatus APIs
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SloDetailParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { SLO_TIMEFRAME_MS } from "./helpers.js";
import type { SloTimeframe } from "./helpers.js";

interface SloData {
  id?: string;
  name?: string;
  type?: string;
  description?: string;
  thresholds?: Array<{ target?: number; timeframe?: string }>;
  tags?: string[];
  monitor_ids?: number[];
  creator?: { email?: string };
  created_at?: number;
  modified_at?: number;
}

export const sloDetailHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as SloDetailParams;
  const detail = params.detail as DetailLevel;
  const now = Date.now();
  const windowMs = SLO_TIMEFRAME_MS[params.timeframe as SloTimeframe];
  const from = now - windowMs;
  const to = now;

  // Fetch SLO definition and status in parallel
  const [sloRaw, statusRaw] = await Promise.all([
    ctx.provider.getSLO(params.slo_id) as Promise<{ data?: SloData }>,
    ctx.provider.getSLOStatus(params.slo_id, from, to) as Promise<{
      data?: {
        attributes?: {
          overall_status?: string;
          sli_value?: number;
          error_budget_remaining?: number;
          [key: string]: unknown;
        };
        sli_value?: number;
        overall_status?: string;
        error_budget_remaining?: { target?: number; value?: number };
      };
    }>,
  ]);

  const slo = sloRaw.data;
  if (!slo?.id) {
    throw noDataError(`SLO ${params.slo_id}`, "current");
  }

  const statusData = statusRaw.data;
  const sliValue = (statusData?.attributes?.sli_value ?? statusData?.sli_value) as number | undefined;
  const errorBudget = statusData?.attributes?.error_budget_remaining ?? statusData?.error_budget_remaining;
  const overallStatus = (statusData?.attributes?.overall_status ?? statusData?.overall_status) as string | undefined;

  // Extract target from thresholds matching the requested timeframe
  const matchingThreshold = slo.thresholds?.find((t) => t.timeframe === params.timeframe);
  const targetPct = matchingThreshold?.target ?? slo.thresholds?.[0]?.target;

  // Compute error budget remaining percentage
  let errorBudgetPct: number | undefined;
  if (typeof errorBudget === "object" && errorBudget !== null) {
    const eb = errorBudget as { value?: number };
    errorBudgetPct = eb.value;
  } else if (typeof errorBudget === "number") {
    errorBudgetPct = errorBudget;
  }

  // Build YAML data
  const yamlData: Record<string, unknown> = {
    name: slo.name ?? "unnamed",
    type: slo.type ?? "unknown",
    description: slo.description ?? "",
    thresholds: slo.thresholds ?? [],
    target_pct: targetPct != null ? String(targetPct) : "",
    current_pct: sliValue != null ? String(Math.round(sliValue * 100) / 100) : "",
    error_budget_remaining: errorBudgetPct != null ? `${Math.round(errorBudgetPct * 100) / 100}%` : "unknown",
    timeframe: params.timeframe,
    tags: slo.tags ?? [],
    monitor_ids: slo.monitor_ids ?? [],
  };

  const yaml = formatYAML(yamlData);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`SLO status: ${overallStatus ?? "unknown"}`);
  if (errorBudgetPct != null) {
    hints.push(`Error budget remaining: ${Math.round(errorBudgetPct * 100) / 100}%`);
  }

  // Assemble output
  const header = `# slo_detail response (${detail} mode)\n\n## SLO ${params.slo_id} (${params.timeframe})\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + yaml + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, 1, 1, 0);

  return { content, hints, pagination };
};
