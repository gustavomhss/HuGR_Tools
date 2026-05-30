// SS-022: Tool 02 — deploy_impact (PRO tier)
// 5 APIs in parallel (Events, Metrics, Spans, Logs, Monitors)
// Before/after comparison, delta calculation, CSV output, factual hints only

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DeployImpactParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import { noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

// Timeframe string → milliseconds
const TIMEFRAME_MS: Record<string, number> = {
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "3h": 3 * 60 * 60_000,
};

interface ImpactRow {
  metric: string;
  before: string;
  after: string;
  delta_pct: string;
  status: string;
}

interface DeployEvent {
  timestamp: number;
  id: string;
  description: string;
}

interface MetricComparison {
  metric: string;
  before: number | null;
  after: number | null;
}

export const deployImpactHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as DeployImpactParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";

  // Step 1: Find the deploy event (anchor point for before/after windows)
  const deploy = await findDeploy(ctx, service, env, params.deploy_id, now, windowMs);

  if (!deploy) {
    throw noDataError(service, params.timeframe);
  }

  // Equal before/after windows based on timeframe
  const afterFrom = deploy.timestamp;
  const afterTo = deploy.timestamp + windowMs;
  const beforeFrom = deploy.timestamp - windowMs;
  const beforeTo = deploy.timestamp;

  // Step 2: 5 APIs in parallel with Promise.allSettled
  const [metricsResult, spansResult, logsResult, monitorsResult, otherDeploysResult] =
    await Promise.allSettled([
      fetchMetricsComparison(ctx, service, env, beforeFrom, beforeTo, afterFrom, afterTo),
      fetchSpans(ctx, service, env, afterFrom, afterTo),
      fetchErrorLogs(ctx, service, env, afterFrom, afterTo),
      fetchMonitors(ctx, service, afterFrom, afterTo),
      fetchDeploysInWindow(ctx, service, env, beforeFrom, afterTo),
    ]);

  // Extract results, degrade gracefully
  const metrics = metricsResult.status === "fulfilled" ? metricsResult.value : [];
  const spans = spansResult.status === "fulfilled" ? spansResult.value : [];
  const logs = logsResult.status === "fulfilled" ? logsResult.value : [];
  const monitors = monitorsResult.status === "fulfilled" ? monitorsResult.value : [];
  const otherDeploys = otherDeploysResult.status === "fulfilled" ? otherDeploysResult.value : [];

  // Track degradation
  const degraded: string[] = [];
  if (metricsResult.status === "rejected") degraded.push("Metrics API unavailable");
  if (spansResult.status === "rejected") degraded.push("Spans API unavailable");
  if (logsResult.status === "rejected") degraded.push("Logs API unavailable");
  if (monitorsResult.status === "rejected") degraded.push("Monitors API unavailable");
  if (otherDeploysResult.status === "rejected") degraded.push("Events API unavailable");

  // Build impact rows with delta calculation
  const rows: ImpactRow[] = metrics.map((m) => {
    const deltaPct = computeDelta(m.before, m.after);
    return {
      metric: m.metric,
      before: m.before !== null ? formatValue(m.metric, m.before) : "N/A",
      after: m.after !== null ? formatValue(m.metric, m.after) : "N/A",
      delta_pct: deltaPct !== null ? `${deltaPct > 0 ? "+" : ""}${deltaPct.toFixed(1)}%` : "N/A",
      status: classifyStatus(m.metric, deltaPct),
    };
  });

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // EDGE: No data at all
  if (shownRows.length === 0 && spans.length === 0 && logs.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build CSV
  const headers = ["metric", "before", "after", "delta_pct", "status"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Build hints (factual only — INV-S008)
  const hints: string[] = [];

  // Deploy info
  const ago = Math.round((now - deploy.timestamp) / 60_000);
  hints.push(`Deploy: ${deploy.description} (${ago}min ago)`);

  // Multiple deploys warning
  const otherCount = otherDeploys.filter((d) => d.id !== deploy.id).length;
  if (otherCount > 0) {
    hints.push(`${otherCount} other deploy(s) detected in the comparison window`);
  }

  // Regression/improvement counts
  const regressions = rows.filter((r) => r.status === "REGRESSION").length;
  const improvements = rows.filter((r) => r.status === "IMPROVEMENT").length;
  const stable = rows.filter((r) => r.status === "STABLE").length;
  if (regressions > 0) hints.push(`${regressions} metric(s) regressed`);
  if (improvements > 0) hints.push(`${improvements} metric(s) improved`);
  if (stable > 0) hints.push(`${stable} metric(s) stable`);

  // Spans hint
  if (spans.length > 0) {
    hints.push(`${spans.length} span(s) sampled in post-deploy window`);
  }

  // Error logs hint
  if (logs.length > 0) {
    hints.push(`${logs.length} error log(s) in post-deploy window`);
  }

  // Monitor state hint
  if (monitors.length > 0) {
    const alerting = monitors.filter((m) => m.state === "Alert" || m.state === "Warn");
    if (alerting.length > 0) {
      hints.push(`${alerting.length} monitor(s) in alert/warn state`);
    }
  }

  // Degradation hints
  for (const d of degraded) {
    hints.push(`Partial data: ${d}`);
  }

  // Assemble output
  const header = `# deploy_impact response (${detail} mode)\n\n## Impact (${service}, ${env})\n\n`;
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

// --- Data fetchers ---

async function findDeploy(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  deployId: string | undefined,
  now: number,
  windowMs: number,
): Promise<DeployEvent | null> {
  // Search a wide window to find the deploy
  const searchFrom = now - windowMs * 4;
  const searchTo = now;
  const filter = deployId
    ? `service:${service} env:${env} type:deployment @evt.id:${deployId}`
    : `service:${service} env:${env} type:deployment`;

  const raw = (await ctx.provider.searchEvents(filter, searchFrom, searchTo)) as {
    events?: Array<{
      id?: number;
      date_happened?: number;
      title?: string;
      text?: string;
    }>;
  };

  const events = (raw.events ?? []).map((e) => {
    return {
      timestamp: e.date_happened ? e.date_happened * 1000 : Date.now(),
      id: e.id != null ? String(e.id) : "",
      description: e.text ?? e.title ?? "deployment",
    };
  });

  if (events.length === 0) return null;

  // If deploy_id specified, find exact match; otherwise most recent
  if (deployId) {
    return events.find((e) => e.id === deployId) ?? events[0]!;
  }

  // Sort by timestamp DESC, return most recent
  events.sort((a, b) => b.timestamp - a.timestamp);
  return events[0]!;
}

async function fetchMetricsComparison(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  beforeFrom: number,
  beforeTo: number,
  afterFrom: number,
  afterTo: number,
): Promise<MetricComparison[]> {
  const metricQueries = [
    { name: "p99_latency", query: `p99:trace.http.request.duration{service:${service},env:${env}}` },
    { name: "p50_latency", query: `p50:trace.http.request.duration{service:${service},env:${env}}` },
    { name: "error_rate", query: `avg:trace.http.request.errors{service:${service},env:${env}}.as_rate()` },
    { name: "throughput", query: `avg:trace.http.request.hits{service:${service},env:${env}}.as_rate()` },
  ];

  const results: MetricComparison[] = [];

  // Query before and after for each metric in parallel
  const promises = metricQueries.map(async (m) => {
    const [before, after] = await Promise.all([
      ctx.provider.queryMetrics(m.query, beforeFrom, beforeTo),
      ctx.provider.queryMetrics(m.query, afterFrom, afterTo),
    ]);

    return {
      metric: m.name,
      before: extractMetricAvg(before),
      after: extractMetricAvg(after),
    };
  });

  const settled = await Promise.allSettled(promises);
  for (const result of settled) {
    if (result.status === "fulfilled") {
      results.push(result.value);
    }
  }

  return results;
}

async function fetchSpans(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<Array<{ resource: string; duration: number }>> {
  const filter = `service:${service} env:${env}`;
  const raw = (await ctx.provider.querySpans(filter, from, to)) as {
    data?: Array<{
      attributes?: {
        resource_name?: string;
        duration?: number;
      };
    }>;
  };

  return (raw.data ?? []).map((s) => ({
    resource: s.attributes?.resource_name ?? "unknown",
    duration: s.attributes?.duration ?? 0,
  }));
}

async function fetchErrorLogs(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<Array<{ message: string; timestamp: number }>> {
  const filter = `service:${service} env:${env} status:error`;
  const raw = (await ctx.provider.searchLogs(filter, from, to)) as {
    data?: Array<{
      attributes?: {
        message?: string;
        timestamp?: string;
      };
    }>;
  };

  return (raw.data ?? []).map((l) => ({
    message: l.attributes?.message ?? "error",
    timestamp: l.attributes?.timestamp ? new Date(l.attributes.timestamp).getTime() : Date.now(),
  }));
}

async function fetchMonitors(
  ctx: ToolContext<DatadogClient>,
  service: string,
  from: number,
  to: number,
): Promise<Array<{ name: string; state: string }>> {
  const raw = (await ctx.provider.getMonitors(`service:${service}`)) as Array<{
    name?: string;
    overall_state?: string;
    modified?: string;
  }>;

  return (Array.isArray(raw) ? raw : [])
    .filter((m) => {
      const modified = m.modified ? new Date(m.modified).getTime() : 0;
      return modified >= from && modified <= to;
    })
    .map((m) => ({
      name: m.name ?? "monitor",
      state: m.overall_state ?? "unknown",
    }));
}

async function fetchDeploysInWindow(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<DeployEvent[]> {
  const filter = `service:${service} env:${env} type:deployment`;
  const raw = (await ctx.provider.searchEvents(filter, from, to)) as {
    events?: Array<{
      id?: number;
      date_happened?: number;
      title?: string;
      text?: string;
    }>;
  };

  return (raw.events ?? []).map((e) => {
    return {
      timestamp: e.date_happened ? e.date_happened * 1000 : Date.now(),
      id: e.id != null ? String(e.id) : "",
      description: e.text ?? e.title ?? "deployment",
    };
  });
}

// --- Helpers ---

function extractMetricAvg(raw: unknown): number | null {
  const data = raw as { series?: Array<{ pointlist?: Array<[number, number]> }> };
  const points = data?.series?.[0]?.pointlist;
  if (!points || points.length === 0) return null;
  const sum = points.reduce((acc, [, val]) => acc + (val ?? 0), 0);
  return sum / points.length;
}

function computeDelta(before: number | null, after: number | null): number | null {
  if (before === null || after === null || before === 0) return null;
  return ((after - before) / before) * 100;
}

function classifyStatus(metric: string, deltaPct: number | null): string {
  if (deltaPct === null) return "N/A";

  // For throughput, an increase is good (IMPROVEMENT), a decrease is bad (REGRESSION)
  // For error_rate and latency, an increase is bad (REGRESSION), a decrease is good (IMPROVEMENT)
  const invertedMetrics = ["throughput"];
  const isInverted = invertedMetrics.includes(metric);

  if (isInverted) {
    if (deltaPct < -10) return "REGRESSION";
    if (deltaPct > 10) return "IMPROVEMENT";
    return "STABLE";
  }

  if (deltaPct > 10) return "REGRESSION";
  if (deltaPct < -10) return "IMPROVEMENT";
  return "STABLE";
}

function formatValue(metric: string, value: number): string {
  if (metric.includes("latency")) {
    // Duration in seconds → display as ms
    if (value < 1) return `${(value * 1000).toFixed(1)}ms`;
    return `${(value * 1000).toFixed(0)}ms`;
  }
  if (metric === "error_rate") {
    return `${(value * 100).toFixed(2)}%`;
  }
  if (metric === "throughput") {
    return `${value.toFixed(1)} req/s`;
  }
  return value.toFixed(2);
}
