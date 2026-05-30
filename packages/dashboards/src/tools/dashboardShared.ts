// Dashboards Tool — dashboard_shared (PRO tier)
// Retrieves shared dashboard config via getSharedDashboard API
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardSharedParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp } from "./helpers.js";

export const dashboardSharedHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardSharedParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getSharedDashboard(params.token)) as {
    id?: string;
    dashboard_id?: string;
    public_url?: string;
    token?: string;
    share_type?: string;
    status?: string;
    author?: { handle?: string };
    created_at?: string;
    updated_at?: string;
    global_time?: unknown;
  };

  // Sentinel — at least public_url or token must be present
  if (!raw.public_url && !raw.token) {
    throw noDataError(`shared dashboard ${params.token}`, "current");
  }

  const yamlData: Record<string, unknown> = {
    id: raw.id ?? "",
    dashboard_id: raw.dashboard_id ?? "",
    public_url: raw.public_url ?? "",
    share_type: raw.share_type ?? "unknown",
    status: raw.status ?? "unknown",
    author: raw.author?.handle ?? "unknown",
    created_at: raw.created_at ? formatTimestamp(raw.created_at) : "",
    updated_at: raw.updated_at ? formatTimestamp(raw.updated_at) : "",
    global_time: raw.global_time ?? "",
  };

  const yaml = formatYAML(yamlData);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`Sharing status: ${raw.status ?? "unknown"}`);

  // Assemble output
  const header = `# dashboard_shared response (${detail} mode)\n\n## Shared Dashboard\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + yaml + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, 1, 1, 0);

  return { content, hints, pagination };
};
