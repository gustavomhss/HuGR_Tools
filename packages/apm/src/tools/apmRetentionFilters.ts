// APM Tool 17 — apm_retention_filters (PRO tier)
// Lists configured APM retention filters via listRetentionFilters
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { ApmRetentionFiltersParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface RetentionFilterRow {
  name: string;
  filter_query: string;
  rate_pct: string;
  enabled: string;
}

export const apmRetentionFiltersHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ApmRetentionFiltersParams;
  const detail = (params.detail ?? "concise") as DetailLevel;

  // Fetch all retention filters
  const raw = (await ctx.provider.listRetentionFilters()) as {
    data?: Array<{
      attributes?: {
        name?: string;
        filter?: { query?: string };
        rate?: number;
        enabled?: boolean;
        [key: string]: unknown;
      };
    }>;
  };

  const filters = raw.data ?? [];

  // EDGE-ARF-001: No data
  if (filters.length === 0) {
    throw noDataError("apm_retention_filters", "configuration");
  }

  // Build rows
  const rows: RetentionFilterRow[] = filters.map((filter) => {
    const attrs = filter.attributes ?? {};
    const rate = attrs.rate ?? 0;
    const ratePct = (rate * 100).toFixed(1);

    return {
      name: attrs.name ?? "unnamed",
      filter_query: attrs.filter?.query ?? "*",
      rate_pct: ratePct,
      enabled: String(attrs.enabled ?? false),
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Compute overall retention rate for hints
  const enabledFilters = rows.filter((r) => r.enabled === "true");
  let overallRate = "N/A";
  if (enabledFilters.length > 0) {
    const totalRate = enabledFilters.reduce(
      (sum, r) => sum + parseFloat(r.rate_pct),
      0,
    );
    const avgRate = totalRate / enabledFilters.length;
    overallRate = `${avgRate.toFixed(1)}%`;
  }

  // Build CSV
  const headers: (keyof RetentionFilterRow)[] = ["name", "filter_query", "rate_pct", "enabled"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`${rows.length} retention filters configured`);
  hints.push(`Overall retention rate: ${overallRate}`);

  // Assemble output
  const header = `# apm_retention_filters response (${detail} mode)\n\n## Retention Filters\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(
    fullContent,
    budget,
    rows.length,
    shownRows.length,
    0,
  );

  return { content, hints, pagination };
};
