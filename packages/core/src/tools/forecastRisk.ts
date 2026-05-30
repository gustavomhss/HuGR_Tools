// SS-027: Tool 12 — forecast_risk (PRO tier)
// 2 APIs (Metrics trend data, SLOs budget burn rates), linear extrapolation
// Identifies services at risk: SLO budget burn, latency trending up, error rates growing
// CSV output, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { ForecastRiskParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

// Risk window string -> milliseconds
const RISK_WINDOW_MS: Record<string, number> = {
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
  "30d": 30 * 24 * 60 * 60_000,
};

// Thresholds for each metric — if projected value exceeds threshold, it's a breach
const METRIC_THRESHOLDS: Record<string, number> = {
  error_rate: 5,         // 5% error rate
  p99_latency: 2000,     // 2000ms p99 latency
  slo_budget_burn: 100,  // 100% budget consumed (0% remaining)
};

type RiskLevel = "critical" | "high" | "medium" | "low";

interface ForecastRow {
  service: string;
  metric: string;
  current: string;
  trend: string;
  projected_breach: string;
  risk_level: string;
}

// --- Linear extrapolation helper ---

function linearExtrapolate(
  points: number[],
  windowMs: number,
): { slope: number; projectedBreachMs: number | null; projectedValue: number } {
  if (points.length < 2) {
    return { slope: 0, projectedBreachMs: null, projectedValue: points[0] ?? 0 };
  }

  // Split into first half and second half
  const mid = Math.floor(points.length / 2);
  const firstHalf = points.slice(0, mid);
  const secondHalf = points.slice(mid);

  // Compute average of each half
  const avg1 = firstHalf.reduce((a, b) => a + b, 0) / firstHalf.length;
  const avg2 = secondHalf.reduce((a, b) => a + b, 0) / secondHalf.length;

  // slope = (avg2 - avg1) / (windowMs / 2) — change per ms
  const halfWindowMs = windowMs / 2;
  const slope = halfWindowMs > 0 ? (avg2 - avg1) / halfWindowMs : 0;

  // Current value is the last data point
  const currentValue = points[points.length - 1]!;

  // Project forward: how many ms until threshold is reached
  // projectedValue at time T = currentValue + slope * T
  const projectedValue = currentValue + slope * windowMs;

  return { slope, projectedBreachMs: null, projectedValue };
}

function computeBreachMs(
  currentValue: number,
  slope: number,
  threshold: number,
  isHigherWorse: boolean,
): number | null {
  if (slope === 0) return null;

  if (isHigherWorse) {
    // Breach when value rises above threshold
    if (currentValue >= threshold) return 0; // Already breached
    if (slope <= 0) return null; // Trending down, no breach
    return (threshold - currentValue) / slope;
  } else {
    // Breach when value drops below threshold (e.g., SLO budget remaining -> 0)
    if (currentValue <= threshold) return 0; // Already breached
    if (slope >= 0) return null; // Trending up, no breach
    return (threshold - currentValue) / slope; // slope is negative, result is positive
  }
}

function classifyRisk(breachMs: number | null): RiskLevel {
  if (breachMs === null) return "low";
  if (breachMs <= 0) return "critical"; // Already breached

  const hours = breachMs / (60 * 60_000);
  if (hours < 24) return "critical";     // < 24h away
  if (hours < 72) return "high";         // < 3d away
  if (hours < 168) return "medium";      // < 7d away
  return "low";                          // > 7d away
}

function formatBreachEta(breachMs: number | null): string {
  if (breachMs === null) return "none";
  if (breachMs <= 0) return "now";

  const hours = breachMs / (60 * 60_000);
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  if (hours < 24) return `${hours.toFixed(1)}h`;
  return `${(hours / 24).toFixed(1)}d`;
}

function formatTrend(slope: number, unit: string): string {
  if (Math.abs(slope) < 1e-12) return "flat";
  // Convert slope from per-ms to per-hour
  const perHour = slope * 60 * 60_000;
  const direction = perHour > 0 ? "+" : "";
  return `${direction}${perHour.toFixed(4)}${unit}/h`;
}

// --- Main handler ---

export const forecastRiskHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as ForecastRiskParams;
  const env = params.environment ?? "production";
  const riskWindow = params.risk_window ?? "7d";
  const windowMs = RISK_WINDOW_MS[riskWindow] ?? RISK_WINDOW_MS["7d"]!;
  const detail = "concise" as DetailLevel;
  const now = Date.now();

  // Determine which services to scan
  let services: string[];
  if (params.service) {
    services = [params.service];
  } else {
    // EDGE-FR-001: No service → scan all via Service Catalog
    services = await fetchAllServiceNames(ctx);
  }

  if (services.length === 0) {
    return {
      content: `# forecast_risk response\n\nNo services found in Service Catalog.\n\n## Hints\n- No services found. Verify your Datadog Service Catalog configuration.`,
      hints: ["No services found in Service Catalog"],
    };
  }

  // For each service, analyze 3 metrics in parallel
  const allRows: ForecastRow[] = [];

  for (const service of services) {
    const rows = await analyzeService(ctx, service, env, now, windowMs, riskWindow);
    allRows.push(...rows);
  }

  // If no service specified, show only medium+ risk
  let filteredRows: ForecastRow[];
  if (!params.service) {
    filteredRows = allRows.filter(
      (r) => r.risk_level === "critical" || r.risk_level === "high" || r.risk_level === "medium",
    );
  } else {
    filteredRows = allRows;
  }

  // Sort: critical first, then high, medium, low
  const riskOrder: Record<string, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  filteredRows.sort((a, b) => (riskOrder[a.risk_level] ?? 4) - (riskOrder[b.risk_level] ?? 4));

  // Apply max results
  const maxResults = getMaxResults(detail);
  const shownRows = filteredRows.slice(0, maxResults);

  // Build CSV output
  const headers = ["service", "metric", "current", "trend", "projected_breach", "risk_level"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  const scope = params.service ?? "all services";
  let content = `# forecast_risk response (${riskWindow} window)\n\n`;
  content += `## Risk Forecast (${scope}, ${env})\n\n`;

  if (filteredRows.length === 0) {
    content += "No risks detected above threshold.\n";
  } else {
    content += csv;
  }

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  const criticalCount = filteredRows.filter((r) => r.risk_level === "critical").length;
  const highCount = filteredRows.filter((r) => r.risk_level === "high").length;
  const mediumCount = filteredRows.filter((r) => r.risk_level === "medium").length;

  if (criticalCount > 0) {
    hints.push(`${criticalCount} metric(s) at critical risk (breach < 24h)`);
  }
  if (highCount > 0) {
    hints.push(`${highCount} metric(s) at high risk (breach < 3d)`);
  }
  if (mediumCount > 0) {
    hints.push(`${mediumCount} metric(s) at medium risk (breach < 7d)`);
  }
  if (criticalCount === 0 && highCount === 0 && mediumCount === 0) {
    hints.push("No metrics at medium risk or above");
  }

  hints.push(`${services.length} service(s) scanned over ${riskWindow} window`);

  if (!params.service && allRows.length > filteredRows.length) {
    const lowCount = allRows.length - filteredRows.length;
    hints.push(`${lowCount} low-risk metric(s) omitted (specify service for full report)`);
  }

  content += `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;

  const budget = getTokenBudget(detail, ctx.env);
  const { content: finalContent, pagination } = enforceTokenBudget(
    content, budget, filteredRows.length, shownRows.length, 0,
  );

  return { content: finalContent, hints, pagination };
};

// --- Per-service analysis ---

async function analyzeService(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  now: number,
  windowMs: number,
  riskWindow: string,
): Promise<ForecastRow[]> {
  const from = now - windowMs;

  // 2 API groups in parallel: Metrics (error_rate + p99_latency) and SLOs (budget burn)
  const [metricsResults, sloResult] = await Promise.allSettled([
    Promise.allSettled([
      ctx.provider.queryMetrics(
        `avg:trace.http.request.errors{service:${service},env:${env}}.as_rate()`,
        from,
        now,
      ),
      ctx.provider.queryMetrics(
        `p99:trace.http.request.duration{service:${service},env:${env}}`,
        from,
        now,
      ),
    ]),
    ctx.provider.getSLOs(),
  ]);

  const rows: ForecastRow[] = [];

  // --- Error rate analysis ---
  if (metricsResults.status === "fulfilled") {
    const [errorResult, latencyResult] = metricsResults.value;

    // Error rate
    if (errorResult.status === "fulfilled") {
      const points = extractPointValues(errorResult.value);
      if (points.length >= 2) {
        const { slope } = linearExtrapolate(points, windowMs);
        const currentValue = points[points.length - 1]!;
        const breachMs = computeBreachMs(currentValue, slope, METRIC_THRESHOLDS["error_rate"]!, true);
        const risk = classifyRisk(breachMs);

        rows.push({
          service,
          metric: "error_rate",
          current: `${currentValue.toFixed(2)}%`,
          trend: formatTrend(slope, "%"),
          projected_breach: formatBreachEta(breachMs),
          risk_level: risk,
        });
      }
    }

    // P99 latency
    if (latencyResult.status === "fulfilled") {
      const points = extractPointValues(latencyResult.value);
      if (points.length >= 2) {
        const { slope } = linearExtrapolate(points, windowMs);
        const currentValue = points[points.length - 1]!;
        const breachMs = computeBreachMs(currentValue, slope, METRIC_THRESHOLDS["p99_latency"]!, true);
        const risk = classifyRisk(breachMs);

        rows.push({
          service,
          metric: "p99_latency",
          current: `${currentValue.toFixed(0)}ms`,
          trend: formatTrend(slope, "ms"),
          projected_breach: formatBreachEta(breachMs),
          risk_level: risk,
        });
      }
    }
  }

  // --- SLO budget burn analysis ---
  if (sloResult.status === "fulfilled") {
    const sloData = sloResult.value as {
      data?: Array<{
        name?: string;
        tags?: string[];
        overall_status?: Array<{
          error_budget_remaining?: number;
          span_precision?: number;
        }>;
      }>;
    };

    const slos = (sloData.data ?? []).filter((s) => {
      const name = (s.name ?? "").toLowerCase();
      const tags = (s.tags ?? []).join(" ").toLowerCase();
      return name.includes(service.toLowerCase()) || tags.includes(`service:${service.toLowerCase()}`);
    });

    for (const slo of slos) {
      const budgetRemaining = slo.overall_status?.[0]?.error_budget_remaining ?? 100;
      // Budget consumed percentage
      const consumed = 100 - budgetRemaining;

      // For SLO budget burn, we model the burn rate linearly:
      // If consumed% of budget is used over the observation window,
      // project when 100% will be consumed.
      // Treat it as: current consumed value trending towards threshold (100%)
      // slope: consumed / windowMs (linear assumption over the window)
      const slope = windowMs > 0 ? consumed / windowMs : 0;
      const breachMs = computeBreachMs(consumed, slope, METRIC_THRESHOLDS["slo_budget_burn"]!, true);
      const risk = classifyRisk(breachMs);

      const sloLabel = slo.name ? `slo_budget_burn(${truncateName(slo.name, 30)})` : "slo_budget_burn";

      rows.push({
        service,
        metric: sloLabel,
        current: `${budgetRemaining.toFixed(1)}% remaining`,
        trend: formatTrend(slope, "%"),
        projected_breach: formatBreachEta(breachMs),
        risk_level: risk,
      });
    }
  }

  return rows;
}

// --- Data extraction helpers ---

function extractPointValues(raw: unknown): number[] {
  const data = raw as { series?: Array<{ pointlist?: Array<[number, number]> }> };
  const points = data?.series?.[0]?.pointlist;
  if (!points || points.length === 0) return [];
  return points.map(([, val]) => val ?? 0);
}

async function fetchAllServiceNames(ctx: ToolContext<DatadogClient>): Promise<string[]> {
  const raw = (await ctx.provider.getServiceCatalog()) as {
    data?: Array<{ attributes?: { schema?: { "dd-service"?: string } } }>;
  };

  return (raw.data ?? [])
    .map((s) => s.attributes?.schema?.["dd-service"] ?? "")
    .filter((name) => name.length > 0);
}

function truncateName(name: string, maxLen: number): string {
  if (name.length <= maxLen) return name;
  return name.slice(0, maxLen - 3) + "...";
}
