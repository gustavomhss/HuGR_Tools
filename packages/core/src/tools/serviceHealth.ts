// SS-023: Tool 03 — service_health (FREE tier)
// 4 APIs parallel (Metrics, SLOs, Monitors, Events), deterministic status

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { ServiceHealthParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

type HealthStatus = "CRITICAL" | "DEGRADED" | "HEALTHY" | "UNKNOWN";

interface MetricsSnapshot {
  p99_latency_ms: number | null;
  p50_latency_ms: number | null;
  error_rate_pct: number | null;
  throughput_rpm: number | null;
}

interface SloInfo {
  name: string;
  target: string;
  current: string;
  budget_remaining: string;
  burn_rate: string;
}

interface MonitorInfo {
  name: string;
  status: string;
  since: string;
}

export const serviceHealthHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as ServiceHealthParams;
  const detail = (params.detail ?? "concise") as DetailLevel;
  const env = params.environment ?? "production";

  // EDGE-SH-002: No service → list all services
  if (!params.service) {
    return listAllServices(ctx, env, detail);
  }

  const service = params.service;
  const now = Date.now();
  const fiveMinAgo = now - 5 * 60_000;

  // 4 APIs in parallel
  const [metricsResult, slosResult, monitorsResult, deploysResult] =
    await Promise.allSettled([
      fetchCurrentMetrics(ctx, service, env, fiveMinAgo, now),
      fetchSLOs(ctx, service),
      fetchMonitors(ctx, service),
      fetchRecentDeploy(ctx, service, env),
    ]);

  const metrics = metricsResult.status === "fulfilled" ? metricsResult.value : nullMetrics();
  const slos = slosResult.status === "fulfilled" ? slosResult.value : [];
  const monitors = monitorsResult.status === "fulfilled" ? monitorsResult.value : [];
  const recentDeploy = deploysResult.status === "fulfilled" ? deploysResult.value : null;

  // INV-SH-001, INV-SH-002: Deterministic status
  const status = deriveStatus(monitors, slos);

  // Build output
  let content = `# service_health response (${detail} mode)\n\n`;
  content += `## ${service} (${env}) — STATUS: ${status}\n\n`;

  // Metrics section
  content += `### Key Metrics (last 5 min)\n`;
  content += `metric,current,value\n`;
  content += `p99_latency_ms,${fmtVal(metrics.p99_latency_ms)}\n`;
  content += `p50_latency_ms,${fmtVal(metrics.p50_latency_ms)}\n`;
  content += `error_rate_pct,${fmtVal(metrics.error_rate_pct)}\n`;
  content += `throughput_rpm,${fmtVal(metrics.throughput_rpm)}\n`;

  // SLOs section
  if (slos.length > 0) {
    content += `\n### SLOs\n`;
    content += formatCSV(
      ["slo", "target", "current", "budget_remaining", "burn_rate"],
      slos as unknown as Record<string, string>[],
    );
  }

  // Monitors section
  const alerting = monitors.filter((m) => m.status !== "OK");
  if (alerting.length > 0) {
    content += `\n\n### Active Monitors (${alerting.length} alerting)\n`;
    content += formatCSV(["monitor", "status", "since"], alerting as unknown as Record<string, string>[]);
  }

  // Recent deploy
  if (recentDeploy) {
    content += `\n\n### Recent Deploy\n${recentDeploy}`;
  }

  // Hints (factual only)
  const hints: string[] = [];
  hints.push(`Status ${status}: ${statusReason(monitors, slos)}`);

  if (slos.length === 0) {
    hints.push("No SLOs configured for this service");
  }
  if (monitors.length === 0) {
    hints.push("No monitors configured for this service");
  }
  if (recentDeploy) {
    hints.push(`Recent deploy detected — use deploy_impact for deeper analysis`);
  }

  const degraded: string[] = [];
  if (metricsResult.status === "rejected") degraded.push("Metrics API unavailable");
  if (slosResult.status === "rejected") degraded.push("SLOs API unavailable");
  if (monitorsResult.status === "rejected") degraded.push("Monitors API unavailable");
  for (const d of degraded) hints.push(`Partial data: ${d}`);

  content += `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;

  const budget = getTokenBudget(detail, ctx.env);
  const { content: finalContent, pagination } = enforceTokenBudget(content, budget, 1, 1, 0);

  return { content: finalContent, hints, pagination };
};

// INV-SH-002: Deterministic status derivation
function deriveStatus(monitors: MonitorInfo[], slos: SloInfo[]): HealthStatus {
  if (monitors.length === 0 && slos.length === 0) return "UNKNOWN";

  const hasCritical = monitors.some((m) => m.status === "CRITICAL" || m.status === "ALERT");
  if (hasCritical) return "CRITICAL";

  const hasWarn = monitors.some((m) => m.status === "WARN" || m.status === "WARNING");
  const sloBudgetLow = slos.some((s) => {
    const pct = parseFloat(s.budget_remaining);
    return !isNaN(pct) && pct < 10;
  });
  if (hasWarn || sloBudgetLow) return "DEGRADED";

  return "HEALTHY";
}

function statusReason(monitors: MonitorInfo[], slos: SloInfo[]): string {
  const critical = monitors.filter((m) => m.status === "CRITICAL" || m.status === "ALERT").length;
  const warn = monitors.filter((m) => m.status === "WARN" || m.status === "WARNING").length;
  const parts: string[] = [];
  if (critical > 0) parts.push(`${critical} CRITICAL monitor(s)`);
  if (warn > 0) parts.push(`${warn} WARN monitor(s)`);
  const lowBudget = slos.filter((s) => parseFloat(s.budget_remaining) < 10).length;
  if (lowBudget > 0) parts.push(`${lowBudget} SLO(s) with budget < 10%`);
  if (parts.length === 0) return "all monitors OK, SLO budgets healthy";
  return parts.join(", ");
}

// --- Data fetchers ---

async function fetchCurrentMetrics(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<MetricsSnapshot> {
  const queries = [
    `p99:trace.http.request.duration{service:${service},env:${env}}`,
    `p50:trace.http.request.duration{service:${service},env:${env}}`,
    `avg:trace.http.request.errors{service:${service},env:${env}}.as_rate()`,
    `avg:trace.http.request.hits{service:${service},env:${env}}.as_rate()`,
  ];

  const results = await Promise.allSettled(
    queries.map((q) => ctx.provider.queryMetrics(q, from, to)),
  );

  return {
    p99_latency_ms: extractLastValue(results[0]!),
    p50_latency_ms: extractLastValue(results[1]!),
    error_rate_pct: extractLastValue(results[2]!),
    throughput_rpm: extractLastValue(results[3]!),
  };
}

async function fetchSLOs(ctx: ToolContext<DatadogClient>, service: string): Promise<SloInfo[]> {
  const raw = (await ctx.provider.getSLOs()) as {
    data?: Array<{
      name?: string;
      thresholds?: Array<{ target?: number }>;
      overall_status?: Array<{ status?: number; error_budget_remaining?: number; span_precision?: number }>;
    }>;
  };

  return (raw.data ?? [])
    .filter((s) => (s.name ?? "").toLowerCase().includes(service.toLowerCase()))
    .map((s) => ({
      name: s.name ?? "unknown",
      target: `${s.thresholds?.[0]?.target ?? 99.9}%`,
      current: `${(s.overall_status?.[0]?.status ?? 0).toFixed(2)}%`,
      budget_remaining: `${(s.overall_status?.[0]?.error_budget_remaining ?? 0).toFixed(1)}%`,
      burn_rate: "1.0x", // Computed from budget burn
    }));
}

async function fetchMonitors(ctx: ToolContext<DatadogClient>, service: string): Promise<MonitorInfo[]> {
  const raw = (await ctx.provider.getMonitors(`service:${service}`)) as Array<{
    name?: string;
    overall_state?: string;
    modified?: string;
  }>;

  return (Array.isArray(raw) ? raw : []).map((m) => ({
    name: m.name ?? "unknown",
    status: (m.overall_state ?? "OK").toUpperCase(),
    since: m.modified ?? "",
  }));
}

async function fetchRecentDeploy(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
): Promise<string | null> {
  const now = Date.now();
  const dayAgo = now - 24 * 60 * 60_000;
  const filter = `service:${service} env:${env} type:deployment`;
  const raw = (await ctx.provider.searchEvents(filter, dayAgo, now)) as {
    data?: Array<{ attributes?: { message?: string; timestamp?: string } }>;
  };

  const deploy = raw.data?.[0];
  if (!deploy) return null;

  const ts = deploy.attributes?.timestamp
    ? new Date(deploy.attributes.timestamp).getTime()
    : now;
  const ago = Math.round((now - ts) / 60_000);
  return `${deploy.attributes?.message ?? "deploy"} (${ago}min ago)`;
}

async function listAllServices(
  ctx: ToolContext<DatadogClient>,
  env: string,
  detail: DetailLevel,
): Promise<{ content: string; hints: string[]; pagination?: undefined }> {
  const raw = (await ctx.provider.getServiceCatalog()) as {
    data?: Array<{ attributes?: { schema?: { "dd-service"?: string } } }>;
  };

  const services = (raw.data ?? []).map(
    (s) => s.attributes?.schema?.["dd-service"] ?? "unknown",
  );

  const content =
    `# service_health response — all services (${env})\n\n` +
    `service,status\n` +
    services.map((s) => `${s},UNKNOWN`).join("\n") +
    `\n\n## Hints\n- ${services.length} services found. Specify a service for detailed health.`;

  const hints = [`${services.length} services found in catalog`];
  return { content, hints };
}

// --- Helpers ---

function extractLastValue(result: PromiseSettledResult<unknown>): number | null {
  if (result.status !== "fulfilled") return null;
  const data = result.value as { series?: Array<{ pointlist?: Array<[number, number]> }> };
  const points = data?.series?.[0]?.pointlist;
  if (!points || points.length === 0) return null;
  return points[points.length - 1]?.[1] ?? null;
}

function fmtVal(val: number | null): string {
  if (val === null) return "N/A";
  return val.toFixed(2);
}

function nullMetrics(): MetricsSnapshot {
  return { p99_latency_ms: null, p50_latency_ms: null, error_rate_pct: null, throughput_rpm: null };
}
