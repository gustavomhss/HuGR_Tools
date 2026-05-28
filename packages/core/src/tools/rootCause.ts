// SS-025: Tool 05 — root_cause (PRO tier, XL — 8 APIs)
// Collects and correlates data from ALL available Datadog sources.
// Does NOT conclude cause — provides all correlated data for the client LLM to reason over.
// YAML output (nested cross-signal data not suited for CSV).

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { RootCauseParams } from "../schemas/index.js";
import { formatYAML, enforceTokenBudget } from "@hugr-datadog/shared";
import { noDataError } from "@hugr-datadog/shared";
import { findTemporalCorrelations, type TimestampedEvent } from "@hugr-datadog/shared";
import { TOKEN_BUDGET_DETAILED } from "@hugr-datadog/shared";

// Timeframe string -> milliseconds
const TIMEFRAME_MS: Record<string, number> = {
  "15m": 15 * 60_000,
  "30m": 30 * 60_000,
  "1h": 60 * 60_000,
  "3h": 3 * 60 * 60_000,
  "6h": 6 * 60 * 60_000,
};

type ApiStatus = "ok" | "error";

interface DataCompleteness {
  events: ApiStatus;
  metrics: ApiStatus;
  spans: ApiStatus;
  logs: ApiStatus;
  monitors: ApiStatus;
  slos: ApiStatus;
  incidents: ApiStatus;
  dependencies: ApiStatus | "skipped";
}

interface DeployInfo {
  timestamp: string;
  description: string;
}

interface ErrorInfo {
  message: string;
  count: number;
  first_seen: string;
}

interface MonitorInfo {
  name: string;
  status: string;
}

interface SloInfo {
  name: string;
  target: string;
  budget_remaining: string;
}

interface IncidentInfo {
  title: string;
  status: string;
  created: string;
}

interface DependencyInfo {
  name: string;
  type: string;
}

export const rootCauseHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as RootCauseParams;
  const now = Date.now();
  const windowMs = TIMEFRAME_MS[params.timeframe] ?? 3_600_000;
  const from = now - windowMs;
  const to = now;
  const service = params.service;
  const env = params.environment ?? "production";
  const includeDeps = params.include_dependencies ?? true;

  // INV-RC-001: All 8 APIs in parallel via Promise.allSettled
  const [
    eventsResult,
    metricsResult,
    spansResult,
    logsResult,
    monitorsResult,
    slosResult,
    incidentsResult,
    depsResult,
  ] = await Promise.allSettled([
    fetchEvents(ctx, service, env, from, to),
    fetchMetrics(ctx, service, env, from, to),
    fetchSlowSpans(ctx, service, env, from, to),
    fetchErrorLogs(ctx, service, env, from, to),
    fetchMonitors(ctx, service),
    fetchSLOs(ctx, service),
    fetchIncidents(ctx, service),
    includeDeps
      ? fetchDependencies(ctx)
      : Promise.resolve([] as DependencyInfo[]),
  ]);

  // Extract results — graceful degradation (INV-RC-007)
  const events = eventsResult.status === "fulfilled" ? eventsResult.value : [];
  const metrics = metricsResult.status === "fulfilled" ? metricsResult.value : nullMetrics();
  const spans = spansResult.status === "fulfilled" ? spansResult.value : [];
  const logs = logsResult.status === "fulfilled" ? logsResult.value : [];
  const monitors = monitorsResult.status === "fulfilled" ? monitorsResult.value : [];
  const slos = slosResult.status === "fulfilled" ? slosResult.value : [];
  const incidents = incidentsResult.status === "fulfilled" ? incidentsResult.value : [];
  const dependencies = depsResult.status === "fulfilled" ? depsResult.value : [];

  // INV-RC-004: data_completeness section
  const completeness: DataCompleteness = {
    events: eventsResult.status === "fulfilled" ? "ok" : "error",
    metrics: metricsResult.status === "fulfilled" ? "ok" : "error",
    spans: spansResult.status === "fulfilled" ? "ok" : "error",
    logs: logsResult.status === "fulfilled" ? "ok" : "error",
    monitors: monitorsResult.status === "fulfilled" ? "ok" : "error",
    slos: slosResult.status === "fulfilled" ? "ok" : "error",
    incidents: incidentsResult.status === "fulfilled" ? "ok" : "error",
    dependencies: includeDeps
      ? (depsResult.status === "fulfilled" ? "ok" : "error")
      : "skipped",
  };

  // Check if we have ANY data at all
  const hasAnyData =
    events.length > 0 ||
    metrics.p99_latency_ms !== null ||
    metrics.error_rate_pct !== null ||
    spans.length > 0 ||
    logs.length > 0 ||
    monitors.length > 0 ||
    slos.length > 0 ||
    incidents.length > 0;

  if (!hasAnyData) {
    throw noDataError(service, params.timeframe);
  }

  // INV-RC-005: Temporal correlation using +-5min window across all signals
  const allTimestampedEvents: TimestampedEvent[] = [];

  for (const e of events) {
    allTimestampedEvents.push({
      timestamp: e.tsMs,
      type: "deploy",
      description: e.description,
    });
  }

  for (const l of logs) {
    allTimestampedEvents.push({
      timestamp: l.tsMs,
      type: "error_log",
      description: l.message,
    });
  }

  for (const s of spans) {
    allTimestampedEvents.push({
      timestamp: s.tsMs,
      type: "slow_span",
      description: `${s.resource} (${formatMs(s.durationMs)})`,
    });
  }

  for (const m of monitors) {
    if (m.modifiedMs) {
      allTimestampedEvents.push({
        timestamp: m.modifiedMs,
        type: "monitor_alert",
        description: `${m.name}: ${m.status}`,
      });
    }
  }

  const correlations = findTemporalCorrelations(allTimestampedEvents);

  // Build status_summary
  const alertingMonitors = monitors.filter(
    (m) => m.status === "ALERT" || m.status === "WARN",
  );
  const lowestSloBudget = slos.length > 0
    ? Math.min(...slos.map((s) => s.budgetRemainingPct))
    : null;

  // Compute error rate baseline delta description
  let errorRateSummary = "N/A";
  if (metrics.error_rate_pct !== null) {
    errorRateSummary = `${metrics.error_rate_pct.toFixed(2)}%`;
    if (metrics.error_rate_baseline_pct !== null && metrics.error_rate_baseline_pct > 0) {
      const delta = ((metrics.error_rate_pct - metrics.error_rate_baseline_pct) / metrics.error_rate_baseline_pct) * 100;
      if (Math.abs(delta) >= 1) {
        errorRateSummary += ` (${delta > 0 ? "+" : ""}${delta.toFixed(0)}% vs baseline)`;
      }
    }
  }

  const statusSummary: Record<string, string> = {
    monitors: alertingMonitors.length > 0
      ? `${alertingMonitors.length} alerting`
      : "all OK",
    slo_budget: lowestSloBudget !== null
      ? `${lowestSloBudget.toFixed(1)}% remaining`
      : "no SLOs",
    error_rate: errorRateSummary,
  };

  // Build deploys section
  const deploys: DeployInfo[] = events.map((e) => ({
    timestamp: formatTime(e.tsMs),
    description: e.description,
  }));

  // Build metrics section
  const metricsSection: Record<string, string | number> = {};
  if (metrics.p99_latency_ms !== null) metricsSection["p99_latency_ms"] = roundNum(metrics.p99_latency_ms);
  if (metrics.p50_latency_ms !== null) metricsSection["p50_latency_ms"] = roundNum(metrics.p50_latency_ms);
  if (metrics.error_rate_pct !== null) metricsSection["error_rate_pct"] = roundNum(metrics.error_rate_pct);
  if (metrics.throughput_rpm !== null) metricsSection["throughput_rpm"] = roundNum(metrics.throughput_rpm);

  // Build errors section — aggregate by message, sorted by count DESC
  const errorMap = new Map<string, ErrorInfo>();
  for (const l of logs) {
    const key = l.message.slice(0, 120); // Truncate for grouping
    const existing = errorMap.get(key);
    if (existing) {
      existing.count += 1;
      if (l.tsMs < new Date(existing.first_seen).getTime() || isNaN(new Date(existing.first_seen).getTime())) {
        existing.first_seen = formatTime(l.tsMs);
      }
    } else {
      errorMap.set(key, {
        message: key,
        count: 1,
        first_seen: formatTime(l.tsMs),
      });
    }
  }
  const errors = [...errorMap.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  // Build monitors section
  const monitorsSection: MonitorInfo[] = monitors
    .filter((m) => m.status === "ALERT" || m.status === "WARN")
    .map((m) => ({
      name: m.name,
      status: m.status,
    }));

  // Build SLOs section
  const slosSection: SloInfo[] = slos.map((s) => ({
    name: s.name,
    target: `${s.targetPct}%`,
    budget_remaining: `${s.budgetRemainingPct.toFixed(1)}%`,
  }));

  // Build incidents section
  const incidentsSection: IncidentInfo[] = incidents.map((i) => ({
    title: i.title,
    status: i.status,
    created: i.created,
  }));

  // Build dependencies section
  const depsSection: DependencyInfo[] = dependencies
    .filter((d) =>
      d.name.toLowerCase().includes(service.toLowerCase()) ||
      d.type === "upstream" ||
      d.type === "downstream",
    )
    .slice(0, 20);

  // Assemble the YAML data structure
  const yamlData: Record<string, unknown> = {
    service,
    environment: env,
    timeframe: params.timeframe,
    status_summary: statusSummary,
    data_completeness: completeness,
  };

  if (deploys.length > 0) {
    yamlData["deploys"] = deploys;
  }

  if (Object.keys(metricsSection).length > 0) {
    yamlData["metrics"] = metricsSection;
  }

  if (errors.length > 0) {
    yamlData["errors"] = errors;
  }

  if (monitorsSection.length > 0) {
    yamlData["monitors"] = monitorsSection;
  }

  if (slosSection.length > 0) {
    yamlData["slos"] = slosSection;
  }

  if (incidentsSection.length > 0) {
    yamlData["incidents"] = incidentsSection;
  }

  if (includeDeps && depsSection.length > 0) {
    yamlData["dependencies"] = depsSection;
  }

  if (correlations.length > 0) {
    yamlData["correlations"] = correlations.slice(0, 10);
  }

  // Format as YAML
  const yamlContent = formatYAML(yamlData);

  // Build hints (factual only — INV-S008)
  const hints: string[] = [];

  // Deploy hints
  if (events.length > 0) {
    const latestDeploy = events[0]!;
    const ago = Math.round((now - latestDeploy.tsMs) / 60_000);
    hints.push(`${events.length} deploy(s) detected. Latest: ${latestDeploy.description} (${ago}min ago)`);
  }

  // Monitor hints
  if (alertingMonitors.length > 0) {
    hints.push(`${alertingMonitors.length} monitor(s) in alert/warn state`);
  }

  // SLO hints
  const atRiskSlos = slos.filter((s) => s.budgetRemainingPct < 10);
  if (atRiskSlos.length > 0) {
    hints.push(`${atRiskSlos.length} SLO(s) with budget < 10%`);
  }

  // Error log hints
  if (logs.length > 0) {
    hints.push(`${logs.length} error log(s) in timeframe, ${errors.length} unique group(s)`);
  }

  // Slow spans hints
  if (spans.length > 0) {
    const slowest = spans.reduce((a, b) => (a.durationMs > b.durationMs ? a : b));
    hints.push(`${spans.length} slow span(s). Slowest: ${slowest.resource} at ${formatMs(slowest.durationMs)}`);
  }

  // Incident hints
  if (incidents.length > 0) {
    hints.push(`${incidents.length} open incident(s)`);
  }

  // INV-RC-006: Strongest correlations flagged in hints
  if (correlations.length > 0) {
    hints.push(`${correlations.length} temporal correlation(s) detected (+-5min window)`);
    // Surface the strongest (first) correlations
    for (const c of correlations.slice(0, 3)) {
      hints.push(c);
    }
  }

  // Data completeness degradation hints
  const failedApis = Object.entries(completeness)
    .filter(([, status]) => status === "error")
    .map(([api]) => api);
  if (failedApis.length > 0) {
    hints.push(`Partial data: ${failedApis.join(", ")} API(s) unavailable`);
  }

  // No deploys or changes
  if (events.length === 0 && failedApis.length === 0) {
    hints.push("No deploy or config changes detected in timeframe");
  }

  // INV-RC-002: Always uses detailed token budget (5,000 tokens)
  const { content, pagination } = enforceTokenBudget(
    yamlContent,
    TOKEN_BUDGET_DETAILED,
    1,
    1,
    0,
  );

  return { content, hints, pagination };
};

// --- Data fetchers ---

interface RawDeployEvent {
  tsMs: number;
  description: string;
}

async function fetchEvents(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<RawDeployEvent[]> {
  const filter = `service:${service} env:${env} (type:deployment OR type:config_change)`;
  const raw = (await ctx.provider.searchEvents(filter, from, to)) as {
    events?: Array<{
      date_happened?: number;
      title?: string;
      text?: string;
    }>;
  };

  return (raw.events ?? [])
    .map((e) => {
      return {
        tsMs: e.date_happened ? e.date_happened * 1000 : Date.now(),
        description: e.text ?? e.title ?? "unknown event",
      };
    })
    .sort((a, b) => b.tsMs - a.tsMs);
}

interface MetricsResult {
  p99_latency_ms: number | null;
  p50_latency_ms: number | null;
  error_rate_pct: number | null;
  error_rate_baseline_pct: number | null;
  throughput_rpm: number | null;
}

async function fetchMetrics(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<MetricsResult> {
  const midpoint = from + (to - from) / 2;

  const queries = [
    `p99:trace.http.request.duration{service:${service},env:${env}}`,
    `p50:trace.http.request.duration{service:${service},env:${env}}`,
    `avg:trace.http.request.errors{service:${service},env:${env}}.as_rate()`,
    `avg:trace.http.request.hits{service:${service},env:${env}}.as_rate()`,
  ];

  // Current window + error rate baseline (first half for baseline comparison)
  const [p99Res, p50Res, errRes, tpRes, errBaselineRes] = await Promise.allSettled([
    ctx.provider.queryMetrics(queries[0]!, from, to),
    ctx.provider.queryMetrics(queries[1]!, from, to),
    ctx.provider.queryMetrics(queries[2]!, from, to),
    ctx.provider.queryMetrics(queries[3]!, from, to),
    ctx.provider.queryMetrics(queries[2]!, from, midpoint),
  ]);

  const p99 = extractMetricAvg(p99Res);
  const p50 = extractMetricAvg(p50Res);
  const errRate = extractMetricAvg(errRes);
  const throughput = extractMetricAvg(tpRes);
  const errBaseline = extractMetricAvg(errBaselineRes);

  return {
    p99_latency_ms: p99 !== null ? p99 * 1000 : null, // seconds -> ms
    p50_latency_ms: p50 !== null ? p50 * 1000 : null,
    error_rate_pct: errRate !== null ? errRate * 100 : null,
    error_rate_baseline_pct: errBaseline !== null ? errBaseline * 100 : null,
    throughput_rpm: throughput !== null ? throughput * 60 : null, // per-second -> per-minute
  };
}

interface RawSpan {
  resource: string;
  durationMs: number;
  tsMs: number;
}

async function fetchSlowSpans(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<RawSpan[]> {
  const filter = `service:${service} env:${env}`;
  const raw = (await ctx.provider.querySpans(filter, from, to)) as {
    data?: Array<{
      attributes?: {
        resource_name?: string;
        duration?: number;
        timestamp?: string;
      };
    }>;
  };

  return (raw.data ?? [])
    .map((s) => ({
      resource: s.attributes?.resource_name ?? "unknown",
      durationMs: (s.attributes?.duration ?? 0) * 1_000_000_000 > 1
        ? (s.attributes?.duration ?? 0) / 1_000_000 // nanoseconds -> ms
        : (s.attributes?.duration ?? 0) * 1000, // seconds -> ms
      tsMs: s.attributes?.timestamp
        ? new Date(s.attributes.timestamp).getTime()
        : Date.now(),
    }))
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, 20);
}

interface RawLogEntry {
  message: string;
  tsMs: number;
}

async function fetchErrorLogs(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<RawLogEntry[]> {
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
    tsMs: l.attributes?.timestamp
      ? new Date(l.attributes.timestamp).getTime()
      : Date.now(),
  }));
}

interface RawMonitor {
  name: string;
  status: string;
  modifiedMs: number | null;
}

async function fetchMonitors(
  ctx: ToolContext<DatadogClient>,
  service: string,
): Promise<RawMonitor[]> {
  const raw = (await ctx.provider.getMonitors(`service:${service}`)) as Array<{
    name?: string;
    overall_state?: string;
    modified?: string;
  }>;

  return (Array.isArray(raw) ? raw : []).map((m) => ({
    name: m.name ?? "unknown",
    status: (m.overall_state ?? "OK").toUpperCase(),
    modifiedMs: m.modified ? new Date(m.modified).getTime() : null,
  }));
}

interface RawSlo {
  name: string;
  targetPct: number;
  budgetRemainingPct: number;
}

async function fetchSLOs(
  ctx: ToolContext<DatadogClient>,
  service: string,
): Promise<RawSlo[]> {
  const raw = (await ctx.provider.getSLOs()) as {
    data?: Array<{
      name?: string;
      tags?: string[];
      thresholds?: Array<{ target?: number }>;
      overall_status?: Array<{
        error_budget_remaining?: number;
      }>;
    }>;
  };

  return (raw.data ?? [])
    .filter((s) => {
      const name = (s.name ?? "").toLowerCase();
      const tags = (s.tags ?? []).join(" ").toLowerCase();
      return name.includes(service.toLowerCase()) || tags.includes(`service:${service.toLowerCase()}`);
    })
    .map((s) => ({
      name: s.name ?? "unknown",
      targetPct: s.thresholds?.[0]?.target ?? 99.9,
      budgetRemainingPct: s.overall_status?.[0]?.error_budget_remaining ?? 100,
    }));
}

interface RawIncident {
  title: string;
  status: string;
  created: string;
}

async function fetchIncidents(
  ctx: ToolContext<DatadogClient>,
  service: string,
): Promise<RawIncident[]> {
  const raw = (await ctx.provider.getIncidents(service)) as {
    data?: Array<{
      attributes?: {
        title?: string;
        status?: string;
        created?: string;
      };
    }>;
  };

  return (raw.data ?? []).map((i) => ({
    title: i.attributes?.title ?? "unknown incident",
    status: i.attributes?.status ?? "unknown",
    created: i.attributes?.created ?? "",
  }));
}

async function fetchDependencies(
  ctx: ToolContext<DatadogClient>,
): Promise<DependencyInfo[]> {
  const raw = (await ctx.provider.getServiceCatalog()) as {
    data?: Array<{
      attributes?: {
        schema?: {
          "dd-service"?: string;
          integrations?: { dependencies?: string[] };
        };
      };
    }>;
  };

  const deps: DependencyInfo[] = [];
  for (const entry of raw.data ?? []) {
    const svcName = entry.attributes?.schema?.["dd-service"] ?? "unknown";
    const dependencies = entry.attributes?.schema?.integrations?.dependencies ?? [];
    for (const dep of dependencies) {
      deps.push({ name: dep, type: "dependency" });
    }
    if (dependencies.length === 0) {
      deps.push({ name: svcName, type: "service" });
    }
  }

  return deps;
}

// --- Helpers ---

function extractMetricAvg(result: PromiseSettledResult<unknown>): number | null {
  if (result.status !== "fulfilled") return null;
  const data = result.value as {
    series?: Array<{ pointlist?: Array<[number, number]> }>;
  };
  const points = data?.series?.[0]?.pointlist;
  if (!points || points.length === 0) return null;
  const sum = points.reduce((acc, [, val]) => acc + (val ?? 0), 0);
  return sum / points.length;
}

function formatTime(tsMs: number): string {
  const d = new Date(tsMs);
  return `${d.getUTCHours().toString().padStart(2, "0")}:${d.getUTCMinutes().toString().padStart(2, "0")}`;
}

function formatMs(ms: number): string {
  if (ms < 1) return `${(ms * 1000).toFixed(0)}us`;
  if (ms < 1000) return `${ms.toFixed(0)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

function roundNum(val: number): number {
  return Math.round(val * 100) / 100;
}

function nullMetrics(): MetricsResult {
  return {
    p99_latency_ms: null,
    p50_latency_ms: null,
    error_rate_pct: null,
    error_rate_baseline_pct: null,
    throughput_rpm: null,
  };
}
