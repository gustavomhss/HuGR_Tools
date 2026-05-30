// Logs Tool — log_archives (PRO tier)
// Lists configured log archives with ordering via getLogArchiveOrder + listLogArchives
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogArchivesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

interface LogArchiveRow {
  name: string;
  destination_type: string;
  filter_query: string;
  rehydration_tags: string;
  state: string;
}

export const logArchivesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogArchivesParams;
  const detail = params.detail as DetailLevel;

  // Fetch archive order and archive list in parallel
  const [orderRaw, listRaw] = await Promise.all([
    ctx.provider.getLogArchiveOrder() as Promise<{
      data?: { attributes?: { archive_ids?: string[] } };
    }>,
    ctx.provider.listLogArchives() as Promise<{
      data?: Array<{
        id?: string;
        type?: string;
        attributes?: {
          name?: string;
          destination?: { type?: string; [key: string]: unknown };
          query?: string;
          include_tags?: boolean;
          rehydration_tags?: string[];
          rehydration_max_scan_size_in_gb?: number;
          state?: string;
          [key: string]: unknown;
        };
      }>;
    }>,
  ]);

  const archiveIds = orderRaw.data?.attributes?.archive_ids ?? [];
  const archives = listRaw.data ?? [];

  // Sort archives by the order from getLogArchiveOrder
  const orderMap = new Map<string, number>();
  archiveIds.forEach((id, idx) => orderMap.set(id, idx));

  const sorted = [...archives].sort((a, b) => {
    const orderA = orderMap.get(a.id ?? "") ?? Number.MAX_SAFE_INTEGER;
    const orderB = orderMap.get(b.id ?? "") ?? Number.MAX_SAFE_INTEGER;
    return (orderA - orderB) || 0;
  });

  // Build rows
  const rows: LogArchiveRow[] = sorted.map((archive) => ({
    name: archive.attributes?.name ?? "unnamed",
    destination_type: archive.attributes?.destination?.type ?? "unknown",
    filter_query: archive.attributes?.query ?? "",
    rehydration_tags: (archive.attributes?.rehydration_tags ?? []).join(";"),
    state: archive.attributes?.state ?? "unknown",
  }));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogArchiveRow)[] = ["name", "destination_type", "filter_query", "rehydration_tags", "state"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} archives configured`
    : `${rows.length} archives configured`);

  // Count by destination type
  const destCounts = new Map<string, number>();
  for (const row of rows) {
    const prev = destCounts.get(row.destination_type) ?? 0;
    destCounts.set(row.destination_type, prev + 1);
  }
  if (destCounts.size > 0) {
    const parts = [...destCounts.entries()].map(([type, count]) => `${type}(${count})`);
    hints.push(`Destinations: ${parts.join(", ")}`);
  }

  // Assemble output
  const header = `# log_archives response (${detail} mode)\n\n## Log Archives\n\n`;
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
