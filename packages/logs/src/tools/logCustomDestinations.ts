// Logs Tool — log_custom_destinations (PRO tier)
// Lists configured log custom destinations via listLogCustomDestinations
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogCustomDestinationsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface LogCustomDestinationRow {
  name: string;
  type: string;
  filter_query: string;
  enabled: string;
}

export const logCustomDestinationsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogCustomDestinationsParams;
  const detail = params.detail as DetailLevel;

  // Fetch all custom destinations
  const raw = (await ctx.provider.listLogCustomDestinations()) as {
    data?: Array<{
      id?: string;
      type?: string;
      attributes?: {
        name?: string;
        type?: string;
        query?: string;
        enabled?: boolean;
        [key: string]: unknown;
      };
    }>;
  };

  const destinations = raw.data ?? [];

  // Build rows
  const rows: LogCustomDestinationRow[] = destinations.map((dest) => ({
    name: dest.attributes?.name ?? "unknown",
    type: dest.attributes?.type ?? dest.type ?? "unknown",
    filter_query: dest.attributes?.query ?? "",
    enabled: dest.attributes?.enabled != null ? String(dest.attributes.enabled) : "unknown",
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogCustomDestinationRow)[] = ["name", "type", "filter_query", "enabled"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} custom destinations configured`
    : `${rows.length} custom destinations configured`);

  // Assemble output
  const header = `# log_custom_destinations response (${detail} mode)\n\n## Log Custom Destinations\n\n`;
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
