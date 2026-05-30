// SS-022: Tool 01 — what_changed (FREE tier)
// 4 APIs in parallel (Events, DORA, Monitors, Metrics)
// Temporal correlation ±5min, CSV output, factual hints only

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { WhatChangedParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import { correlateByTimestamp, type TimestampedEvent } from "@hugr-datadog/shared";
import { noDataError } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

// Timeframe string → milliseconds
const TIMEFRAME_MS: Record<string, number> = {
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

interface ChangeRow {
  timestamp: string;
  type: string;
  description: string;
  correlation: string;
}

export const whatChangedHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as WhatChangedParams;
  const now = Date.now();
  const from = now - (TIMEFRAME_MS[params.timeframe] ?? 3_600_000);
  const to = now;
  const detail = (params.detail ?? "concise") as DetailLevel;
  const service = params.service;
  const env = params.environment ?? "production";

  // INV-WC-001: All 4 API calls in parallel (Promise.all)
  const [eventsResult, doraResult, monitorsResult, metricsResult] =
    await Promise.allSettled([
      fetchEvents(ctx, service, env, from, to),
      fetchDORA(ctx, service, from, to),
      fetchMonitors(ctx, service, from, to),
      fetchMetricsDelta(ctx, service, env, from, to),
    ]);

  // INV-WC-004: If any API fails, remaining data still returned
  const events = eventsResult.status === "fulfilled" ? eventsResult.value : [];
  const dora = doraResult.status === "fulfilled" ? doraResult.value : null;
  const monitors = monitorsResult.status === "fulfilled" ? monitorsResult.value : [];
  const metrics = metricsResult.status === "fulfilled" ? metricsResult.value : [];

  // Track degradation
  const degraded: string[] = [];
  if (eventsResult.status === "rejected") degraded.push("Events API unavailable");
  if (doraResult.status === "rejected") degraded.push("DORA API unavailable");
  if (monitorsResult.status === "rejected") degraded.push("Monitors API unavailable");
  if (metricsResult.status === "rejected") degraded.push("Metrics API unavailable");

  // Merge all events into a single timeline
  const allEvents: TimestampedEvent[] = [
    ...events,
    ...monitors,
    ...metrics,
  ];

  // INV-WC-003: Temporal correlation (±5min)
  const correlated = correlateByTimestamp(allEvents, events);

  // Build change rows sorted by timestamp DESC (RF-WC-007)
  const rows: ChangeRow[] = correlated
    .sort((a, b) => b.event.timestamp - a.event.timestamp)
    .map((c) => ({
      timestamp: formatTime(c.event.timestamp),
      type: c.event.type,
      description: c.event.description,
      correlation: c.correlatedWith.length > 0
        ? c.correlatedWith.map((w) => w.label).join("; ")
        : "",
    }));

  // Truncate
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // EDGE-WC-002: No changes
  if (shownRows.length === 0) {
    throw noDataError(service, params.timeframe);
  }

  // Build CSV
  const headers = ["timestamp", "type", "description", "correlation"];
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // Build hints (factual only — INV-WC-003, INV-S008)
  const hints: string[] = [];

  // Deploy hints
  const deploys = events.filter((e) => e.type === "deploy");
  if (deploys.length > 0) {
    const latest = deploys[0]!;
    const ago = Math.round((now - latest.timestamp) / 60_000);
    hints.push(`${deploys.length} deploy(s) in timeframe. Latest: ${latest.description} (${ago}min ago)`);
  }

  // Monitor hints
  const monitorChanges = monitors.length;
  if (monitorChanges > 0) {
    hints.push(`${monitorChanges} monitor(s) changed state in the last ${params.timeframe}`);
  }

  // Metric delta hints
  for (const m of metrics) {
    hints.push(m.description);
  }

  // DORA hints
  if (dora) {
    hints.push(`DORA: ${dora.description}`);
  }

  // Degradation hints
  for (const d of degraded) {
    hints.push(`Partial data: ${d}`);
  }

  // No infrastructure changes
  if (events.length === 0 && degraded.length === 0) {
    hints.push("No deploy or config changes detected in timeframe");
  }

  // EDGE-WC-006: Rapid deploys
  if (deploys.length > 3) {
    hints.push(`${deploys.length} deploys detected — rapid deployment pattern`);
  }

  // Assemble output
  const header = `# what_changed response (${detail} mode)\n\n## Changes (${service}, last ${params.timeframe}, ${env})\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // RF-WC-011: Token budget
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

async function fetchEvents(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<TimestampedEvent[]> {
  // RF-WC-001, RF-WC-008: Only deployment, config_change, feature_flag types
  const filter = `service:${service} env:${env} (type:deployment OR type:config_change OR type:feature_flag)`;
  const raw = (await ctx.provider.searchEvents(filter, from, to)) as {
    events?: Array<{
      date_happened?: number;
      title?: string;
      text?: string;
      tags?: string[];
    }>;
  };

  return (raw.events ?? []).map((e) => {
    const ts = e.date_happened ? e.date_happened * 1000 : Date.now();
    return {
      timestamp: ts,
      type: inferEventType(e.title ?? "", e.tags ?? []),
      description: e.text ?? e.title ?? "unknown event",
    };
  });
}

async function fetchDORA(
  ctx: ToolContext<DatadogClient>,
  service: string,
  from: number,
  to: number,
): Promise<TimestampedEvent | null> {
  const raw = (await ctx.provider.getDORAMetrics(service, from, to)) as {
    data?: { attributes?: { count?: number } };
  };
  const count = raw.data?.attributes?.count ?? 0;
  if (count === 0) return null;
  return {
    timestamp: Date.now(),
    type: "dora",
    description: `${count} deployments in timeframe`,
  };
}

async function fetchMonitors(
  ctx: ToolContext<DatadogClient>,
  service: string,
  from: number,
  to: number,
): Promise<TimestampedEvent[]> {
  const raw = (await ctx.provider.getMonitors(`service:${service}`)) as Array<{
    name?: string;
    overall_state?: string;
    modified?: string;
    id?: number;
  }>;

  return (Array.isArray(raw) ? raw : [])
    .filter((m) => {
      const modified = m.modified ? new Date(m.modified).getTime() : 0;
      return modified >= from && modified <= to;
    })
    .map((m) => ({
      timestamp: m.modified ? new Date(m.modified).getTime() : Date.now(),
      type: "monitor_change",
      description: `${m.name ?? "monitor"}: ${m.overall_state ?? "unknown"}`,
    }));
}

async function fetchMetricsDelta(
  ctx: ToolContext<DatadogClient>,
  service: string,
  env: string,
  from: number,
  to: number,
): Promise<TimestampedEvent[]> {
  const midpoint = from + (to - from) / 2;
  const events: TimestampedEvent[] = [];

  // Error rate delta
  try {
    const query = `avg:trace.http.request.errors{service:${service},env:${env}}.as_rate()`;
    const [before, during] = await Promise.all([
      ctx.provider.queryMetrics(query, from, midpoint),
      ctx.provider.queryMetrics(query, midpoint, to),
    ]);

    const beforeVal = extractMetricAvg(before);
    const duringVal = extractMetricAvg(during);

    if (beforeVal !== null && duringVal !== null && beforeVal > 0) {
      const changePct = ((duringVal - beforeVal) / beforeVal) * 100;
      if (Math.abs(changePct) > 10) {
        events.push({
          timestamp: midpoint,
          type: "metric_shift",
          description: `error_rate ${changePct > 0 ? "+" : ""}${changePct.toFixed(0)}% (${formatRate(beforeVal)} -> ${formatRate(duringVal)})`,
        });
      }
    }
  } catch {
    // EDGE-WC-007: Metrics API fails — continue without
  }

  // Latency delta
  try {
    const query = `avg:trace.http.request.duration{service:${service},env:${env}}.as_count()`;
    const [before, during] = await Promise.all([
      ctx.provider.queryMetrics(query, from, midpoint),
      ctx.provider.queryMetrics(query, midpoint, to),
    ]);

    const beforeVal = extractMetricAvg(before);
    const duringVal = extractMetricAvg(during);

    if (beforeVal !== null && duringVal !== null && beforeVal > 0) {
      const changePct = ((duringVal - beforeVal) / beforeVal) * 100;
      if (Math.abs(changePct) > 20) {
        events.push({
          timestamp: midpoint,
          type: "metric_shift",
          description: `p99 latency ${changePct > 0 ? "+" : ""}${changePct.toFixed(0)}% (${formatMs(beforeVal)} -> ${formatMs(duringVal)})`,
        });
      }
    }
  } catch {
    // Continue without latency data
  }

  return events;
}

// --- Helpers ---

function inferEventType(name: string, tags: string[]): string {
  const lower = name.toLowerCase() + " " + tags.join(" ").toLowerCase();
  if (lower.includes("deploy") || lower.includes("deployment")) return "deploy";
  if (lower.includes("config") || lower.includes("configuration")) return "config_change";
  if (lower.includes("feature") || lower.includes("flag")) return "feature_flag";
  return "deploy"; // Default for events endpoint
}

function extractMetricAvg(raw: unknown): number | null {
  const data = raw as { series?: Array<{ pointlist?: Array<[number, number]> }> };
  const points = data?.series?.[0]?.pointlist;
  if (!points || points.length === 0) return null;
  const sum = points.reduce((acc, [, val]) => acc + (val ?? 0), 0);
  return sum / points.length;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getUTCHours().toString().padStart(2, "0")}:${d.getUTCMinutes().toString().padStart(2, "0")}`;
}

function formatRate(val: number): string {
  return `${(val * 100).toFixed(1)}%`;
}

function formatMs(val: number): string {
  if (val < 1) return `${(val * 1000).toFixed(0)}ms`;
  return `${val.toFixed(0)}ms`;
}
