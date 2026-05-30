// Logs Tool — log_volume (PRO tier)
// Aggregates log volume by service, source, status via aggregateLogs
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogVolumeParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue, TIMEFRAME_MS } from "./queryHelpers.js";

interface LogVolumeRow {
  service: string;
  source: string;
  status: string;
  count: string;
  pct_of_total: string;
}

export const logVolumeHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogVolumeParams;
  const detail = params.detail as DetailLevel;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe]!;
  const from = now - windowMs;
  const to = now;

  const env = params.environment;

  // Build query — include environment, optionally filter by service
  const queryParts: string[] = [`env:${escapeQueryValue(env)}`];
  if (params.service) queryParts.push(`service:${escapeQueryValue(params.service)}`);
  const query = queryParts.join(" ");

  // Aggregate logs by service, source, status
  const raw = (await ctx.provider.aggregateLogs({
    filter: {
      query,
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
    },
    group_by: [
      { facet: "service" },
      { facet: "source" },
      { facet: "status" },
    ],
    compute: [{ aggregation: "count" }],
  })) as {
    data?: {
      buckets?: Array<{
        by?: { service?: string; source?: string; status?: string };
        computes?: { c0?: number };
      }>;
    };
  };

  const buckets = raw.data?.buckets ?? [];

  // EDGE-LV-001: No data
  if (buckets.length === 0) {
    throw noDataError(params.service ?? "all services", params.timeframe);
  }

  // Compute total for percentage
  const total = buckets.reduce((sum, b) => sum + (b.computes?.c0 ?? 0), 0);

  // Build rows
  const rows: LogVolumeRow[] = buckets
    .map((bucket) => {
      const count = bucket.computes?.c0 ?? 0;
      const pct = total > 0 ? ((count / total) * 100).toFixed(1) : "0.0";
      return {
        service: bucket.by?.service ?? "unknown",
        source: bucket.by?.source ?? "unknown",
        status: bucket.by?.status ?? "unknown",
        count: String(count),
        pct_of_total: pct,
      };
    })
    .sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers: (keyof LogVolumeRow)[] = ["service", "source", "status", "count", "pct_of_total"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(`Total: ${total} logs in ${params.timeframe}`);
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} volume groups`
    : `${rows.length} volume groups`);

  // Find top service by count
  const serviceCounts = new Map<string, number>();
  for (const row of rows) {
    const prev = serviceCounts.get(row.service) ?? 0;
    serviceCounts.set(row.service, prev + Number(row.count));
  }
  let topService = "";
  let topCount = 0;
  for (const [svc, cnt] of serviceCounts) {
    if (cnt > topCount) {
      topService = svc;
      topCount = cnt;
    }
  }
  if (topService) {
    const topPct = total > 0 ? ((topCount / total) * 100).toFixed(1) : "0.0";
    hints.push(`Top service: ${topService} (${topPct}%)`);
  }

  // Assemble output
  const header = `# log_volume response (${detail} mode)\n\n## Log Volume (last ${params.timeframe}, ${env})\n\n`;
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
