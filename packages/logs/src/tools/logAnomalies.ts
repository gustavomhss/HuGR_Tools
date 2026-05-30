// Logs Tool — log_anomalies (PRO tier)
// Detects anomalous log patterns by comparing current vs baseline period.
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { LogAnomaliesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults, noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";
import { escapeQueryValue, TIMEFRAME_MS } from "./queryHelpers.js";

interface AnomalyRow {
  pattern: string;
  current_count: string;
  baseline_count: string;
  change_pct: string;
  status: string;
}

interface Bucket {
  by: Record<string, string>;
  computes: Record<string, number>;
}

export const logAnomaliesHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<DatadogClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as LogAnomaliesParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe]!;
  const detail = params.detail as DetailLevel;
  const service = params.service;
  const env = params.environment;

  const query = `service:${escapeQueryValue(service)} env:${escapeQueryValue(env)}`;

  // Current period: now - timeframe to now
  const currentFrom = new Date(now - windowMs).toISOString();
  const currentTo = new Date(now).toISOString();

  // Baseline period: now - 2*timeframe to now - timeframe
  const baselineFrom = new Date(now - 2 * windowMs).toISOString();
  const baselineTo = new Date(now - windowMs).toISOString();

  // Fetch current and baseline in parallel
  const [currentRaw, baselineRaw] = await Promise.all([
    ctx.provider.aggregateLogs({
      filter: { query, from: currentFrom, to: currentTo },
      group_by: [{ facet: "@message_pattern", limit: 20 }],
      compute: [{ aggregation: "count" }],
    }) as Promise<{ data?: { buckets?: Bucket[] } }>,
    ctx.provider.aggregateLogs({
      filter: { query, from: baselineFrom, to: baselineTo },
      group_by: [{ facet: "@message_pattern", limit: 20 }],
      compute: [{ aggregation: "count" }],
    }) as Promise<{ data?: { buckets?: Bucket[] } }>,
  ]);

  const currentBuckets = currentRaw.data?.buckets ?? [];
  const baselineBuckets = baselineRaw.data?.buckets ?? [];

  if (currentBuckets.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build baseline lookup map
  const baselineMap = new Map<string, number>();
  for (const b of baselineBuckets) {
    const pattern = b.by["@message_pattern"] ?? "unknown";
    baselineMap.set(pattern, b.computes["c0"] ?? 0);
  }

  // Build rows
  const rows: AnomalyRow[] = currentBuckets.map((b) => {
    const pattern = b.by["@message_pattern"] ?? "unknown";
    const currentCount = b.computes["c0"] ?? 0;
    const baselineCount = baselineMap.get(pattern);

    let changePct: number;
    let status: string;

    if (baselineCount === undefined || baselineCount === 0) {
      changePct = currentCount > 0 ? 100 : 0;
      status = "new";
    } else {
      changePct = ((currentCount - baselineCount) / baselineCount) * 100;
      if (changePct > 50) {
        status = "spike";
      } else if (changePct < -50) {
        status = "drop";
      } else {
        status = "stable";
      }
    }

    return {
      pattern,
      current_count: String(currentCount),
      baseline_count: baselineCount !== undefined ? String(baselineCount) : "0",
      change_pct: changePct.toFixed(1),
      status,
    };
  });

  // Sort by abs(change_pct) descending
  rows.sort(
    (a, b) => (Math.abs(parseFloat(b.change_pct)) || 0) - (Math.abs(parseFloat(a.change_pct)) || 0),
  );

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // Build CSV
  const headers = ["pattern", "current_count", "baseline_count", "change_pct", "status"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  const anomalousCount = rows.filter((r) => r.status !== "stable").length;
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} patterns (${anomalousCount} anomalous)`
    : `Found ${rows.length} patterns (${anomalousCount} anomalous)`);

  // Biggest spike
  const spikes = rows.filter((r) => r.status === "spike" || r.status === "new");
  if (spikes.length > 0) {
    const biggest = spikes[0]!;
    hints.push(`Biggest spike: ${biggest.pattern} (+${biggest.change_pct}%)`);
  }

  // Assemble output
  const header = `# log_anomalies response (${detail} mode)\n\n## Log Anomalies (${service}, last ${params.timeframe}, ${env})\n\n`;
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
