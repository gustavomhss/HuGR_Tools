// Dashboards Tool — dashboard_template_vars (PRO tier)
// Extracts template variables from a dashboard via getDashboard API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DashboardTemplateVarsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface VarRow {
  name: string;
  default: string;
  prefix: string;
  type: string;
}

export const dashboardTemplateVarsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DashboardTemplateVarsParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getDashboard(params.dashboard_id)) as {
    id?: string;
    template_variables?: Array<{
      name?: string;
      default?: string;
      prefix?: string;
      type?: string;
    }>;
  };

  // Sentinel check — dashboard must exist
  if (!raw.id) {
    throw noDataError(`dashboard ${params.dashboard_id}`, "current");
  }

  const vars = raw.template_variables ?? [];

  const rows: VarRow[] = vars.map((v) => ({
    name: v.name ?? "",
    default: v.default ?? "",
    prefix: v.prefix ?? "",
    type: v.type ?? "",
  }));

  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  const headers: (keyof VarRow)[] = ["name", "default", "prefix", "type"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} template variables`
    : `${rows.length} template variables defined`);

  // Assemble output
  const header = `# dashboard_template_vars response (${detail} mode)\n\n## Template Variables\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
