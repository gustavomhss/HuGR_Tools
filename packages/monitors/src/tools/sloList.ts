// Monitors Tool — slo_list (FREE tier)
// Lists SLOs via searchSLOs API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SloListParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface SloRow {
  id: string;
  name: string;
  type: string;
  target_pct: string;
  current_pct: string;
  status: string;
  tags: string;
}

interface SloSearchItem {
  data?: {
    id?: string;
    name?: string;
    type?: string;
    thresholds?: Array<{ target?: number; timeframe?: string }>;
    overall_status?: Array<{ status?: string; sli_value?: number }>;
    tags?: string[];
  };
  status?: { state?: string; sli_value?: number };
}

export const sloListHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as SloListParams;
  const detail = params.detail as DetailLevel;

  // Build query — combine query and tags_query
  let query = params.query;
  if (params.tags_query) {
    query = query ? `${query} ${params.tags_query}` : params.tags_query;
  }

  const raw = (await ctx.provider.searchSLOs(
    query,
    undefined,
    params.limit,
  )) as { data?: { attributes?: { slos?: SloSearchItem[] }; slos?: SloSearchItem[] } };

  // Handle both response shapes: data.attributes.slos or data.slos
  const slos = raw.data?.attributes?.slos ?? raw.data?.slos ?? [];

  if (slos.length === 0) {
    throw noDataError("SLOs", "current");
  }

  // Build rows
  const rows: SloRow[] = slos.map((slo) => {
    const d = slo.data ?? {};
    const firstThreshold = d.thresholds?.[0];
    const firstStatus = d.overall_status?.[0];
    const sliValue = slo.status?.sli_value ?? firstStatus?.sli_value;
    const status = slo.status?.state ?? firstStatus?.status ?? "unknown";
    const targetPct = firstThreshold?.target;

    return {
      id: d.id ?? "",
      name: d.name ?? "unnamed",
      type: d.type ?? "unknown",
      target_pct: targetPct != null ? String(targetPct) : "",
      current_pct: sliValue != null ? String(Math.round(sliValue * 100) / 100) : "",
      status,
      tags: (d.tags ?? []).join("; "),
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof SloRow)[] = ["id", "name", "type", "target_pct", "current_pct", "status", "tags"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} SLOs`
    : `Found ${rows.length} SLOs`);

  const breachingCount = rows.filter((r) => {
    const target = parseFloat(r.target_pct);
    const current = parseFloat(r.current_pct);
    return !isNaN(target) && !isNaN(current) && current < target;
  }).length;
  if (breachingCount > 0) {
    hints.push(`${breachingCount} breaching target`);
  }

  // Assemble output
  const header = `# slo_list response (${detail} mode)\n\n## SLOs\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
