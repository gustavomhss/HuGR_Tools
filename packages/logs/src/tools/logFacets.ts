// Logs Tool — log_facets (PRO tier)
// Discovers available log facets and their top values for a service.
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogFacetsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError, escapeQueryFilter } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue, TIMEFRAME_MS } from "./queryHelpers.js";

const COMMON_FACETS = [
  "@http.method",
  "@http.status_code",
  "@http.url",
  "@http.url_details.path",
  "host",
  "source",
  "status",
  "@duration",
  "@network.client.ip",
  "service",
];

interface Bucket {
  by: Record<string, string>;
  computes: Record<string, number>;
}

interface FacetRow {
  facet: string;
  top_values: string;
  cardinality: string;
}

export const logFacetsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogFacetsParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe]!;
  const from = new Date(now - windowMs).toISOString();
  const to = new Date(now).toISOString();
  const detail = params.detail as DetailLevel;
  const service = params.service;
  const env = params.environment;

  // Build base query — escape user-provided query to prevent DSL operator injection (R7 MEDIUM)
  let query = `service:${escapeQueryValue(service)} env:${escapeQueryValue(env)}`;
  if (params.query) {
    query += ` ${escapeQueryFilter(params.query)}`;
  }

  // Fetch all facets in parallel
  const facetResults = await Promise.all(
    COMMON_FACETS.map(async (facet) => {
      const raw = (await ctx.provider.aggregateLogs({
        filter: { query, from, to },
        group_by: [{ facet, limit: 10 }],
        compute: [{ aggregation: "count" }],
      })) as { data?: { buckets?: Bucket[] } };

      const buckets = raw.data?.buckets ?? [];
      return { facet, buckets };
    }),
  );

  // Filter out facets with no data
  const facetsWithData = facetResults.filter((f) => f.buckets.length > 0);

  if (facetsWithData.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build rows
  const rows: FacetRow[] = facetsWithData.map((f) => {
    // Top 5 values by count
    const sorted = [...f.buckets].sort(
      (a, b) => ((b.computes["c0"] ?? 0) || 0) - ((a.computes["c0"] ?? 0) || 0),
    );
    const topValues = sorted
      .slice(0, 5)
      .map((b) => b.by[f.facet] ?? "unknown")
      .join(", ");

    return {
      facet: f.facet,
      top_values: topValues,
      cardinality: String(f.buckets.length),
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers = ["facet", "top_values", "cardinality"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} facets`
    : `${rows.length} facets available`);

  // Find highest cardinality facet
  let highestCardFacet = "";
  let highestCard = 0;
  for (const row of rows) {
    const card = parseInt(row.cardinality, 10);
    if (card > highestCard) {
      highestCard = card;
      highestCardFacet = row.facet;
    }
  }
  if (highestCardFacet) {
    hints.push(`High cardinality: ${highestCardFacet} (${highestCard} values)`);
  }

  // Assemble output
  const header = `# log_facets response (${detail} mode)\n\n## Log Facets (${service}, last ${params.timeframe}, ${env})\n\n`;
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
