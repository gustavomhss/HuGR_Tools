// Monitors Tool — slo_corrections (PRO tier)
// Lists status corrections for a specific SLO via getSLOCorrections API
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { SloCorrectionsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { formatTimestamp, truncate } from "./helpers.js";

interface SloCorrectionRow {
  id: string;
  category: string;
  description: string;
  start: string;
  end: string;
  duration_s: string;
  created_by: string;
}

interface CorrectionEntry {
  id?: string;
  type?: string;
  attributes?: {
    category?: string;
    description?: string;
    start?: number;
    end?: number;
    duration?: number;
    creator?: { email?: string };
    created_at?: string;
    [key: string]: unknown;
  };
}

export const sloCorrectionsHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as SloCorrectionsParams;
  const detail = params.detail as DetailLevel;

  const raw = (await ctx.provider.getSLOCorrections(params.slo_id)) as {
    data?: CorrectionEntry[];
  };

  const corrections = raw.data ?? [];

  // Build rows
  const rows: SloCorrectionRow[] = corrections.map((c) => {
    const attrs = c.attributes ?? {};
    const startTs = attrs.start;
    const endTs = attrs.end;
    const durationS = attrs.duration ?? (startTs != null && endTs != null ? Math.max(0, endTs - startTs) : 0);

    return {
      id: c.id ?? "",
      category: attrs.category ?? "unknown",
      description: truncate(attrs.description ?? "", 100),
      start: startTs != null ? formatTimestamp(startTs) : "",
      end: endTs != null ? formatTimestamp(endTs) : "",
      duration_s: String((durationS || 0)),
      created_by: attrs.creator?.email ?? "unknown",
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof SloCorrectionRow)[] = ["id", "category", "description", "start", "end", "duration_s", "created_by"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} corrections for SLO`
    : `${rows.length} corrections for SLO`);

  // Total correction time
  const totalDurationS = rows.reduce((sum, r) => sum + (parseFloat(r.duration_s) || 0), 0);
  if (totalDurationS > 0) {
    const totalHrs = Math.round(totalDurationS / 3600 * 10) / 10;
    hints.push(`Total correction time: ${totalHrs}h`);
  }

  // Assemble output
  const header = `# slo_corrections response (${detail} mode)\n\n## SLO Corrections\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  return { content, hints, pagination };
};
