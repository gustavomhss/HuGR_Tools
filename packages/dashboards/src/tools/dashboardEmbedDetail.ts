// Dashboards Tool — dashboard_embed_detail (PRO tier)
// Retrieves embed graph details via getEmbed API
// YAML output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardEmbedDetailParams } from "../manifest.js";
import { formatYAML, enforceTokenBudget, getTokenBudget, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { truncate } from "./helpers.js";

export const dashboardEmbedDetailHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardEmbedDetailParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getEmbed(params.embed_id)) as {
    embed_id?: string;
    graph_title?: string;
    html?: string;
    dash_name?: string;
    dash_url?: string;
    revoked?: boolean;
    template_variables?: unknown;
  };

  if (!raw.embed_id) {
    throw noDataError(`embed ${params.embed_id}`, "current");
  }

  const yamlData: Record<string, unknown> = {
    embed_id: raw.embed_id,
    graph_title: raw.graph_title ?? "untitled",
    html: truncate(raw.html ?? "", 500),
    dash_name: raw.dash_name ?? "",
    dash_url: raw.dash_url ?? "",
    revoked: raw.revoked ?? false,
    template_variables: raw.template_variables ?? [],
  };

  const yaml = formatYAML(yamlData);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`Embed status: ${raw.revoked ? "revoked" : "active"}`);

  // Assemble output
  const header = `# dashboard_embed_detail response (${detail} mode)\n\n## Embed ${params.embed_id}\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + yaml + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, 1, 1, 0);

  return { content, hints, pagination };
};
