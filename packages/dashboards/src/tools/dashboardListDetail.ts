// Dashboards Tool — dashboard_list_detail (PRO tier)
// Retrieves dashboard list definition via getDashboardList API
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardListDetailParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp } from "./helpers.js";

export const dashboardListDetailHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardListDetailParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getDashboardList(params.list_id)) as {
    id?: number;
    name?: string;
    type?: string;
    dashboard_count?: number;
    author?: { handle?: string; name?: string };
    created?: string;
    modified?: string;
    is_favorite?: boolean;
  };

  if (!raw.id) {
    throw noDataError(`dashboard list ${params.list_id}`, "current");
  }

  const yamlData: Record<string, unknown> = {
    id: raw.id,
    name: raw.name ?? "unnamed",
    type: raw.type ?? "manual_dashboard_list",
    dashboard_count: raw.dashboard_count ?? 0,
    author: raw.author?.handle ?? raw.author?.name ?? "unknown",
    created: raw.created ? formatTimestamp(raw.created) : "",
    modified: raw.modified ? formatTimestamp(raw.modified) : "",
    is_favorite: raw.is_favorite ?? false,
  };

  const yaml = formatYAML(yamlData);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`List contains ${raw.dashboard_count ?? 0} dashboards`);

  // Assemble output
  const header = `# dashboard_list_detail response (${detail} mode)\n\n## Dashboard List ${params.list_id}\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + yaml + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, 1, 1, 0);

  return { content, hints, pagination };
};
