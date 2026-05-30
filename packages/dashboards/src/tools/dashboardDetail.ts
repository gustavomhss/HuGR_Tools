// Dashboards Tool — dashboard_detail (FREE tier)
// Retrieves dashboard definition via getDashboard API
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardDetailParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp } from "./helpers.js";

export const dashboardDetailHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardDetailParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getDashboard(params.dashboard_id)) as {
    id?: string;
    title?: string;
    description?: string;
    layout_type?: string;
    url?: string;
    author_handle?: string;
    created_at?: string;
    modified_at?: string;
    tags?: string[];
    notify_list?: string[];
    restricted_roles?: string[];
    widgets?: unknown[];
    template_variables?: unknown[];
  };

  if (!raw.id) {
    throw noDataError(`dashboard ${params.dashboard_id}`, "current");
  }

  const widgetCount = raw.widgets?.length ?? 0;
  const templateVarCount = raw.template_variables?.length ?? 0;

  const yamlData: Record<string, unknown> = {
    id: raw.id,
    title: raw.title ?? "untitled",
    description: raw.description ?? "",
    layout_type: raw.layout_type ?? "unknown",
    url: raw.url ?? "",
    author_handle: raw.author_handle ?? "unknown",
    created_at: raw.created_at ? formatTimestamp(raw.created_at) : "",
    modified_at: raw.modified_at ? formatTimestamp(raw.modified_at) : "",
    tags: raw.tags ?? [],
    notify_list: raw.notify_list ?? [],
    restricted_roles: raw.restricted_roles ?? [],
    widget_count: widgetCount,
    template_variable_count: templateVarCount,
  };

  const yaml = formatYAML(yamlData);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`Dashboard layout: ${raw.layout_type ?? "unknown"}`);
  hints.push(`${widgetCount} widgets configured`);
  hints.push(`${templateVarCount} template variables defined`);

  // Assemble output
  const header = `# dashboard_detail response (${detail} mode)\n\n## Dashboard ${params.dashboard_id}\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + yaml + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, 1, 1, 0);

  return { content, hints, pagination };
};
