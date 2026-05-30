// Dashboards Tool — dashboard_embeds (PRO tier)
// Lists embeddable graphs via listEmbeds API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardEmbedsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { truncate } from "./helpers.js";

interface EmbedRow {
  embed_id: string;
  graph_title: string;
  dash_name: string;
  revoked: string;
}

export const dashboardEmbedsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardEmbedsParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.listEmbeds()) as {
    embedded_graphs?: Array<{
      embed_id?: string;
      graph_title?: string;
      dash_name?: string;
      revoked?: boolean;
    }>;
  };

  const embeds = raw.embedded_graphs ?? [];

  const rows: EmbedRow[] = embeds.map((e) => ({
    embed_id: e.embed_id ?? "",
    graph_title: truncate(e.graph_title ?? "untitled", 80),
    dash_name: truncate(e.dash_name ?? "", 80),
    revoked: String(e.revoked ?? false),
  }));

  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  const headers: (keyof EmbedRow)[] = ["embed_id", "graph_title", "dash_name", "revoked"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} embeddable graphs`
    : `${rows.length} embeddable graphs configured`);

  // Assemble output
  const header = `# dashboard_embeds response (${detail} mode)\n\n## Embeddable Graphs\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
