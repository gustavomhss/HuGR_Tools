// SS-025: Tool 10 — compare_periods (PRO tier)
// 2 APIs parallel (Metrics period A, Metrics period B), preset + custom periods
// CSV output, delta %, factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { ComparePeriodsParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "@hugr-datadog/shared";
import { noDataError } from "@hugr-datadog/shared";
import { validationError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

// Duration string -> milliseconds
const DURATION_MS: Record<string, number> = {
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

type CompareStatus = "REGRESSION" | "IMPROVEMENT" | "STABLE" | "N/A";

interface CompareRow {
  metric: string;
  period_a: string;
  period_b: string;
  delta_pct: string;
  status: string;
}

interface PeriodWindow {
  from: number;
  to: number;
  label: string;
}

// Metrics where "higher is worse" (latency, error rate)
const HIGHER_IS_WORSE = new Set(["p99_latency_ms", "p50_latency_ms", "error_rate_pct"]);

export const comparePeriodsHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as ComparePeriodsParams;
  const env = params.environment ?? "production";
  const service = params.service;
  const preset = params.preset ?? "this_hour_vs_last_hour";
  const detail = "concise" as DetailLevel;

  // Resolve period windows from preset or custom params
  const { periodA, periodB } = resolvePeriods(preset, params.custom_a, params.custom_b, params.duration);

  // Enforce equal duration
  const durationA = periodA.to - periodA.from;
  const durationB = periodB.to - periodB.from;
  if (Math.abs(durationA - durationB) > 1000) {
    throw validationError("duration", "Period A and Period B must have equal duration.");
  }

  // Default metrics: p99, p50, error rate, throughput
  const metricDefs = [
    {
      key: "p99_latency_ms",
      query: `p99:trace.http.request.duration{service:${service},env:${env}}`,
    },
    {
      key: "p50_latency_ms",
      query: `p50:trace.http.request.duration{service:${service},env:${env}}`,
    },
    {
      key: "error_rate_pct",
      query: `avg:trace.http.request.errors{service:${service},env:${env}}.as_rate()`,
    },
    {
      key: "throughput_rpm",
      query: `avg:trace.http.request.hits{service:${service},env:${env}}.as_rate()`,
    },
  ];

  // 2 APIs per metric — all in parallel via Promise.allSettled
  const allQueries = metricDefs.flatMap((m) => [
    ctx.provider.queryMetrics(m.query, periodA.from, periodA.to),
    ctx.provider.queryMetrics(m.query, periodB.from, periodB.to),
  ]);

  const results = await Promise.allSettled(allQueries);

  // Check if we got any data at all
  let hasAnyData = false;

  // Build comparison rows
  const rows: CompareRow[] = metricDefs.map((m, i) => {
    const resultA = results[i * 2]!;
    const resultB = results[i * 2 + 1]!;

    const valA = resultA.status === "fulfilled" ? extractMetricAvg(resultA.value) : null;
    const valB = resultB.status === "fulfilled" ? extractMetricAvg(resultB.value) : null;

    if (valA !== null || valB !== null) hasAnyData = true;

    const deltaPct = computeDeltaPct(valA, valB);
    const status = deriveStatus(m.key, deltaPct);

    return {
      metric: m.key,
      period_a: fmtVal(valA),
      period_b: fmtVal(valB),
      delta_pct: deltaPct !== null ? `${deltaPct > 0 ? "+" : ""}${deltaPct.toFixed(1)}%` : "N/A",
      status,
    };
  });

  if (!hasAnyData) {
    throw noDataError(service, formatDuration(durationA));
  }

  // Build CSV
  const headers = ["metric", "period_a", "period_b", "delta_pct", "status"];
  const csv = formatCSV(headers, rows as unknown as Record<string, string>[]);

  // Build output
  let content = `# compare_periods response\n\n`;
  content += `## ${service} (${env}) — ${preset}\n`;
  content += `Period A: ${periodA.label}\n`;
  content += `Period B: ${periodB.label}\n\n`;
  content += csv;

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  const regressions = rows.filter((r) => r.status === "REGRESSION");
  const improvements = rows.filter((r) => r.status === "IMPROVEMENT");

  if (regressions.length > 0) {
    hints.push(`${regressions.length} metric(s) regressed > 10%: ${regressions.map((r) => r.metric).join(", ")}`);
  }
  if (improvements.length > 0) {
    hints.push(`${improvements.length} metric(s) improved > 10%: ${improvements.map((r) => r.metric).join(", ")}`);
  }
  if (regressions.length === 0 && improvements.length === 0) {
    hints.push("All metrics stable (within 10% of baseline)");
  }

  // Track degraded APIs
  const degraded: string[] = [];
  for (let i = 0; i < results.length; i++) {
    if (results[i]!.status === "rejected") {
      const metricIdx = Math.floor(i / 2);
      const period = i % 2 === 0 ? "A" : "B";
      degraded.push(`${metricDefs[metricIdx]!.key} period ${period}`);
    }
  }
  for (const d of degraded) {
    hints.push(`Partial data: ${d} unavailable`);
  }

  content += `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;

  const budget = getTokenBudget(detail, ctx.env);
  const { content: finalContent, pagination } = enforceTokenBudget(
    content, budget, rows.length, rows.length, 0,
  );

  return { content: finalContent, hints, pagination };
};

// --- Period resolution ---

function resolvePeriods(
  preset: string,
  customA?: string,
  customB?: string,
  duration?: string,
): { periodA: PeriodWindow; periodB: PeriodWindow } {
  const now = Date.now();

  switch (preset) {
    case "today_vs_yesterday": {
      const todayMidnight = startOfDay(now);
      const yesterdayMidnight = todayMidnight - 24 * 60 * 60_000;
      const elapsed = now - todayMidnight;
      return {
        periodA: {
          from: todayMidnight,
          to: now,
          label: `today ${fmtTime(todayMidnight)} - ${fmtTime(now)}`,
        },
        periodB: {
          from: yesterdayMidnight,
          to: yesterdayMidnight + elapsed,
          label: `yesterday ${fmtTime(yesterdayMidnight)} - ${fmtTime(yesterdayMidnight + elapsed)}`,
        },
      };
    }

    case "this_week_vs_last_week": {
      const mondayThisWeek = startOfWeek(now);
      const mondayLastWeek = mondayThisWeek - 7 * 24 * 60 * 60_000;
      const elapsed = now - mondayThisWeek;
      return {
        periodA: {
          from: mondayThisWeek,
          to: now,
          label: `this week ${fmtTime(mondayThisWeek)} - ${fmtTime(now)}`,
        },
        periodB: {
          from: mondayLastWeek,
          to: mondayLastWeek + elapsed,
          label: `last week ${fmtTime(mondayLastWeek)} - ${fmtTime(mondayLastWeek + elapsed)}`,
        },
      };
    }

    case "this_hour_vs_last_hour": {
      const oneHourMs = 60 * 60_000;
      return {
        periodA: {
          from: now - oneHourMs,
          to: now,
          label: `last 1h (${fmtTime(now - oneHourMs)} - ${fmtTime(now)})`,
        },
        periodB: {
          from: now - 2 * oneHourMs,
          to: now - oneHourMs,
          label: `previous 1h (${fmtTime(now - 2 * oneHourMs)} - ${fmtTime(now - oneHourMs)})`,
        },
      };
    }

    case "this_hour_vs_same_hour_yesterday": {
      const oneHourMs = 60 * 60_000;
      const twentyFourHoursMs = 24 * 60 * 60_000;
      return {
        periodA: {
          from: now - oneHourMs,
          to: now,
          label: `last 1h (${fmtTime(now - oneHourMs)} - ${fmtTime(now)})`,
        },
        periodB: {
          from: now - twentyFourHoursMs - oneHourMs,
          to: now - twentyFourHoursMs,
          label: `same hour yesterday (${fmtTime(now - twentyFourHoursMs - oneHourMs)} - ${fmtTime(now - twentyFourHoursMs)})`,
        },
      };
    }

    case "custom": {
      if (!customA || !customB || !duration) {
        throw validationError(
          "custom_a/custom_b/duration",
          "All three parameters (custom_a, custom_b, duration) are required when preset='custom'.",
        );
      }

      const durationMs = DURATION_MS[duration];
      if (!durationMs) {
        throw validationError("duration", `Invalid duration '${duration}'. Allowed: 1h, 6h, 24h, 7d.`);
      }

      const startA = new Date(customA).getTime();
      const startB = new Date(customB).getTime();

      if (isNaN(startA)) {
        throw validationError("custom_a", `Invalid ISO 8601 date: '${customA}'.`);
      }
      if (isNaN(startB)) {
        throw validationError("custom_b", `Invalid ISO 8601 date: '${customB}'.`);
      }

      return {
        periodA: {
          from: startA,
          to: startA + durationMs,
          label: `${customA} + ${duration}`,
        },
        periodB: {
          from: startB,
          to: startB + durationMs,
          label: `${customB} + ${duration}`,
        },
      };
    }

    default:
      throw validationError("preset", `Unknown preset '${preset}'.`);
  }
}

// --- Helpers ---

function extractMetricAvg(raw: unknown): number | null {
  const data = raw as { series?: Array<{ pointlist?: Array<[number, number]> }> };
  const points = data?.series?.[0]?.pointlist;
  if (!points || points.length === 0) return null;
  const sum = points.reduce((acc, [, val]) => acc + (val ?? 0), 0);
  return sum / points.length;
}

function computeDeltaPct(valA: number | null, valB: number | null): number | null {
  if (valA === null || valB === null) return null;
  if (valB === 0) return valA === 0 ? 0 : null;
  return ((valA - valB) / Math.abs(valB)) * 100;
}

function deriveStatus(metricKey: string, deltaPct: number | null): CompareStatus {
  if (deltaPct === null) return "N/A";

  const threshold = 10;
  const higherIsWorse = HIGHER_IS_WORSE.has(metricKey);

  if (Math.abs(deltaPct) <= threshold) return "STABLE";

  if (higherIsWorse) {
    // For latency/errors: positive delta = regression, negative = improvement
    return deltaPct > 0 ? "REGRESSION" : "IMPROVEMENT";
  } else {
    // For throughput: negative delta = regression, positive = improvement
    return deltaPct < 0 ? "REGRESSION" : "IMPROVEMENT";
  }
}

function fmtVal(val: number | null): string {
  if (val === null) return "N/A";
  return val.toFixed(2);
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return d.toISOString().slice(0, 16).replace("T", " ");
}

function startOfDay(ts: number): number {
  const d = new Date(ts);
  d.setUTCHours(0, 0, 0, 0);
  return d.getTime();
}

function startOfWeek(ts: number): number {
  const d = new Date(ts);
  d.setUTCHours(0, 0, 0, 0);
  // getUTCDay: 0=Sun, 1=Mon ... 6=Sat. Shift to Monday-based.
  const dayOfWeek = d.getUTCDay();
  const daysFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  return d.getTime() - daysFromMonday * 24 * 60 * 60_000;
}

function formatDuration(ms: number): string {
  const hours = ms / (60 * 60_000);
  if (hours < 24) return `${hours.toFixed(0)}h`;
  return `${(hours / 24).toFixed(0)}d`;
}
