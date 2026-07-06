// SS-025: Tool 04 — error_analysis (PRO tier)
// 3 APIs in parallel (Logs, Events, Metrics), error grouping by root cause pattern,
// NEW vs EXISTING classification, deploy correlation ±5min, CSV output

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { ErrorAnalysisParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import { noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

// Timeframe string -> milliseconds
const TIMEFRAME_MS: Record<string, number> = {
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

// ±5 min temporal correlation window for deploy matching
const DEPLOY_CORRELATION_WINDOW_MS = 5 * 60_000;

interface LogEntry {
  timestamp: number;
  message: string;
  status: string;
}

interface DeployEvent {
  timestamp: number;
  description: string;
}

interface ErrorGroup {
  pattern: string;
  count: number;
  firstSeen: number;
  lastSeen: number;
  timestamps: number[];
}

interface ErrorGroupRow {
  error_group: string;
  status: string;
  count: string;
  first_seen: string;
  trend: string;
  correlated_deploy: string;
}

export const errorAnalysisHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as ErrorAnalysisParams;
  const now = Date.now();
  const timeframeMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = now - timeframeMs;
  const to = now;
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";
  const severity = params.severity ?? "all";

  // INV-EA-001: 3 API calls in parallel (Promise.allSettled)
  const [logsResult, deploysResult, metricsResult] = await Promise.allSettled([
    fetchErrorLogs(ctx, service, env, severity, from, to),
    fetchDeploys(ctx, service, env, from, to),
    fetchErrorRateMetrics(ctx, service, env, from, to),
  ]);

  const logs = logsResult.status === "fulfilled" ? logsResult.value : [];
  const deploys = deploysResult.status === "fulfilled" ? deploysResult.value : [];
  const _errorRateData = metricsResult.status === "fulfilled" ? metricsResult.value : null;

  // Track degradation
  const degraded: string[] = [];
  if (logsResult.status === "rejected") degraded.push("Logs API unavailable");
  if (deploysResult.status === "rejected") degraded.push("Events API unavailable");
  if (metricsResult.status === "rejected") degraded.push("Metrics API unavailable");

  // EDGE-EA-001: No error logs
  if (logs.length === 0 && degraded.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // INV-EA-002: Group errors deterministically by message pattern
  const groups = groupErrorsByPattern(logs);

  // INV-EA-003: Classify NEW vs EXISTING
  // NEW = first occurrence is in the second half of the timeframe
  const midpoint = from + timeframeMs / 2;

  // INV-EA-004: Correlate with deploys using ±5min window
  // INV-EA-005: Compute trend (UP/DOWN/STABLE)
  const rows: ErrorGroupRow[] = groups.map((group) => {
    const isNew = group.firstSeen >= midpoint;
    const trend = computeTrend(group.timestamps, midpoint);
    const correlatedDeploy = findCorrelatedDeploy(group.firstSeen, deploys);

    return {
      error_group: truncatePattern(group.pattern, 80),
      status: isNew ? "NEW" : "EXISTING",
      count: String(group.count),
      first_seen: formatTimestamp(group.firstSeen),
      trend,
      correlated_deploy: correlatedDeploy ?? "",
    };
  });

  // INV-EA-006: Sort by count descending (highest volume first)
  rows.sort((a, b) => parseInt(b.count, 10) - parseInt(a.count, 10));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // EDGE-EA-002: No groups after filtering
  if (shownRows.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build CSV output
  const headers = ["error_group", "status", "count", "first_seen", "trend", "correlated_deploy"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  let content = `# error_analysis response (${detail} mode)\n\n`;
  content += `## Error Groups (${service}, last ${params.timeframe}, ${env})\n\n`;
  content += csv;

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  const newCount = rows.filter((r) => r.status === "NEW").length;
  const existingCount = rows.filter((r) => r.status === "EXISTING").length;
  hints.push(`${rows.length} error group(s): ${newCount} NEW, ${existingCount} EXISTING`);

  const totalErrors = groups.reduce((sum, g) => sum + g.count, 0);
  hints.push(`${totalErrors} total error(s) in ${params.timeframe}`);

  if (deploys.length > 0) {
    const latest = deploys[0]!;
    const ago = Math.round((now - latest.timestamp) / 60_000);
    hints.push(`${deploys.length} deploy(s) in timeframe. Latest: ${latest.description} (${ago}min ago)`);
  }

  const correlatedCount = rows.filter((r) => r.correlated_deploy !== "").length;
  if (correlatedCount > 0) {
    hints.push(`${correlatedCount} error group(s) correlated with a deploy (+-5min window)`);
  }

  const upTrend = rows.filter((r) => r.trend === "UP").length;
  if (upTrend > 0) {
    hints.push(`${upTrend} error group(s) trending UP`);
  }

  if (severity !== "all") {
    hints.push(`Filtered to severity: ${severity}`);
  }

  for (const d of degraded) {
    hints.push(`Partial data: ${d}`);
  }

  content += `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;

  // RF-EA-011: Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content: finalContent, pagination } = enforceTokenBudget(
    content, budget, rows.length, shownRows.length, 0,
  );

  return { content: finalContent, hints, pagination };
};

// --- Data fetchers ---

async function fetchErrorLogs(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  severity: string,
  from: number,
  to: number,
): Promise<LogEntry[]> {
  // Build filter: service + env + status level
  let filter = `service:${service} env:${env}`;
  if (severity === "error") {
    filter += " status:error";
  } else if (severity === "critical") {
    filter += " status:critical";
  } else {
    // severity "all" — still restrict to error/critical logs
    filter += " (status:error OR status:critical)";
  }

  const raw = (await ctx.provider.searchLogs(filter, from, to)) as {
    data?: Array<{
      attributes?: {
        timestamp?: string;
        message?: string;
        status?: string;
      };
    }>;
  };

  return (raw.data ?? []).map((entry) => {
    const attrs = entry.attributes ?? {};
    return {
      timestamp: attrs.timestamp ? new Date(attrs.timestamp).getTime() : Date.now(),
      message: attrs.message ?? "unknown error",
      status: attrs.status ?? "error",
    };
  });
}

async function fetchDeploys(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<DeployEvent[]> {
  const filter = `service:${service} env:${env} type:deployment`;
  // /v1/events returns { events: [{ date_happened (unix sec), title, text }] },
  // NOT { data: [{ attributes }] }. Reading the wrong shape left deploy
  // correlation permanently empty; match the sibling tools (rootCause etc.).
  const raw = (await ctx.provider.searchEvents(filter, from, to)) as {
    events?: Array<{
      date_happened?: number;
      title?: string;
      text?: string;
    }>;
  };

  return (raw.events ?? [])
    .map((e) => ({
      timestamp: e.date_happened ? e.date_happened * 1000 : Date.now(),
      description: e.text ?? e.title ?? "deploy",
    }))
    .sort((a, b) => b.timestamp - a.timestamp); // Most recent first
}

async function fetchErrorRateMetrics(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<unknown> {
  const query = `avg:trace.http.request.errors{service:${service},env:${env}}.as_rate()`;
  return ctx.provider.queryMetrics(query, from, to);
}

// --- Grouping ---

function groupErrorsByPattern(logs: LogEntry[]): ErrorGroup[] {
  const groups = new Map<string, ErrorGroup>();

  for (const log of logs) {
    const pattern = extractPattern(log.message);
    const existing = groups.get(pattern);

    if (existing) {
      existing.count++;
      existing.timestamps.push(log.timestamp);
      if (log.timestamp < existing.firstSeen) existing.firstSeen = log.timestamp;
      if (log.timestamp > existing.lastSeen) existing.lastSeen = log.timestamp;
    } else {
      groups.set(pattern, {
        pattern,
        count: 1,
        firstSeen: log.timestamp,
        lastSeen: log.timestamp,
        timestamps: [log.timestamp],
      });
    }
  }

  return Array.from(groups.values());
}

/**
 * Extract a deterministic error pattern from a log message.
 * Uses the first line of a stack trace or the first meaningful line of the message.
 * Normalizes variable data (hex IDs, UUIDs, numbers) to reduce cardinality.
 */
function extractPattern(message: string): string {
  // Take first line (stack trace or error message)
  const firstLine = message.split("\n")[0]?.trim() ?? message;

  // Normalize: replace UUIDs, hex strings, numbers to reduce cardinality
  let normalized = firstLine;
  // UUIDs: xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
  normalized = normalized.replace(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
    "<UUID>",
  );
  // Hex IDs (8+ chars)
  normalized = normalized.replace(/\b0x[0-9a-f]{4,}\b/gi, "<HEX>");
  // Long numeric IDs (6+ digits)
  normalized = normalized.replace(/\b\d{6,}\b/g, "<ID>");
  // IP addresses
  normalized = normalized.replace(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g, "<IP>");
  // Timestamps in various formats
  normalized = normalized.replace(
    /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[.\dZ]*/g,
    "<TIMESTAMP>",
  );

  return normalized;
}

// --- Trend computation ---

/**
 * INV-EA-005: Trend = UP if count in second half > first half,
 * DOWN if less, STABLE otherwise.
 */
function computeTrend(timestamps: number[], midpoint: number): "UP" | "DOWN" | "STABLE" {
  let firstHalf = 0;
  let secondHalf = 0;

  for (const ts of timestamps) {
    if (ts < midpoint) {
      firstHalf++;
    } else {
      secondHalf++;
    }
  }

  if (secondHalf > firstHalf) return "UP";
  if (secondHalf < firstHalf) return "DOWN";
  return "STABLE";
}

// --- Deploy correlation ---

/**
 * INV-EA-004: Find the closest deploy within ±5min of the error group's first occurrence.
 */
function findCorrelatedDeploy(
  errorFirstSeen: number,
  deploys: DeployEvent[],
): string | null {
  let closest: DeployEvent | null = null;
  let closestDelta = Infinity;

  for (const deploy of deploys) {
    const delta = Math.abs(deploy.timestamp - errorFirstSeen);
    if (delta <= DEPLOY_CORRELATION_WINDOW_MS && delta < closestDelta) {
      closest = deploy;
      closestDelta = delta;
    }
  }

  if (!closest) return null;

  const deltaMin = Math.round(closestDelta / 60_000);
  const sign = closest.timestamp <= errorFirstSeen ? "-" : "+";
  return `${truncatePattern(closest.description, 40)} (${sign}${deltaMin}min)`;
}

// --- Helpers ---

function truncatePattern(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + "...";
}

function formatTimestamp(ts: number): string {
  const d = new Date(ts);
  return d.toISOString().replace("T", " ").slice(0, 19) + "Z";
}
