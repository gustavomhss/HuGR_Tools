// SS-029: Tool 14 — detect_anomalies (PRO tier)
// 2 APIs parallel (Metrics time series, Events for correlation)
// Sigma-based anomaly detection, temporal event correlation, CSV output
// Factual hints only (INV-S008)

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DatadogClient } from "../adapter/client.js";
import type { DetectAnomaliesParams } from "../manifest.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "@hugr-datadog/shared";
import { noDataError } from "@hugr-datadog/shared";
import { TEMPORAL_CORRELATION_WINDOW_MS } from "@hugr-datadog/shared";
import type { DetailLevel } from "@hugr-datadog/shared";

// Timeframe string -> milliseconds
const TIMEFRAME_MS: Record<string, number> = {
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

// Sensitivity -> sigma threshold
const SENSITIVITY_SIGMA: Record<string, number> = {
  low: 3,
  medium: 2,
  high: 1.5,
};

// Default key metrics to scan when metric is omitted
const KEY_METRICS = [
  { key: "latency", query: (s: string, e: string) => `avg:trace.http.request.duration{service:${s},env:${e}}` },
  { key: "error_rate", query: (s: string, e: string) => `avg:trace.http.request.errors{service:${s},env:${e}}.as_rate()` },
  { key: "throughput", query: (s: string, e: string) => `avg:trace.http.request.hits{service:${s},env:${e}}.as_rate()` },
  { key: "saturation", query: (s: string, e: string) => `avg:system.cpu.user{service:${s},env:${e}}` },
];

interface AnomalyRow {
  timestamp: string;
  metric: string;
  value: string;
  baseline: string;
  deviation_sigma: string;
  correlated_event: string;
}

interface TimeSeriesPoint {
  timestamp: number;
  value: number;
}

interface EventRecord {
  timestamp: number;
  description: string;
}

// --- Statistics helper ---

function computeStats(values: number[]): { mean: number; stddev: number } {
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return { mean, stddev: Math.sqrt(variance) };
}

export const detectAnomaliesHandler = async (rawParams: Record<string, unknown>, ctx: ToolContext<DatadogClient>): Promise<ToolResult> => {
  const params = rawParams as unknown as DetectAnomaliesParams;
  const service = params.service;
  const env = params.environment ?? "production";
  const timeframe = params.timeframe ?? "24h";
  const sensitivity = params.sensitivity ?? "medium";
  const detail = "concise" as DetailLevel;

  const sigmaThreshold = SENSITIVITY_SIGMA[sensitivity] ?? 2;
  const windowMs = TIMEFRAME_MS[timeframe] ?? 24 * 60 * 60_000;
  const now = Date.now();
  const from = now - windowMs;

  // Determine which metrics to scan
  const metricsToScan = params.metric
    ? [{ key: params.metric, query: (_s: string, _e: string) => params.metric! }]
    : KEY_METRICS;

  // Build metric queries
  const metricQueries = metricsToScan.map((m) => ({
    key: m.key,
    queryStr: m.query(service, env),
  }));

  // 2 API categories in parallel: all metrics time series + events for correlation
  const [metricsResults, eventsResult] = await Promise.allSettled([
    // Fetch all metric time series in parallel
    Promise.allSettled(
      metricQueries.map((m) => ctx.provider.queryMetrics(m.queryStr, from, now)),
    ),
    // Fetch events for temporal correlation
    ctx.provider.searchEvents(
      `service:${service} env:${env}`,
      from,
      now,
    ),
  ]);

  // Extract metric series
  const metricSeries: Array<{ key: string; points: TimeSeriesPoint[] }> = [];

  if (metricsResults.status === "fulfilled") {
    const innerResults = metricsResults.value;
    for (let i = 0; i < metricQueries.length; i++) {
      const result = innerResults[i]!;
      if (result.status === "fulfilled") {
        const points = extractTimeSeries(result.value);
        metricSeries.push({ key: metricQueries[i]!.key, points });
      }
    }
  }

  // Extract events
  const events: EventRecord[] = [];
  if (eventsResult.status === "fulfilled") {
    const raw = eventsResult.value as {
      events?: Array<{
        date_happened?: number;
        title?: string;
        text?: string;
      }>;
    };
    for (const e of raw.events ?? []) {
      const ts = e.date_happened ? e.date_happened * 1000 : 0;
      if (ts > 0) {
        events.push({
          timestamp: ts,
          description: e.text ?? e.title ?? "event",
        });
      }
    }
  }

  // Check if we got any data
  const totalPoints = metricSeries.reduce((sum, s) => sum + s.points.length, 0);
  if (totalPoints === 0) {
    throw noDataError(service, timeframe);
  }

  // Detect anomalies across all metric series
  const anomalies: AnomalyRow[] = [];

  for (const series of metricSeries) {
    if (series.points.length < 3) continue; // Need enough data for statistics

    const values = series.points.map((p) => p.value);
    const { mean, stddev } = computeStats(values);

    // Skip if no variance (stddev === 0 means all values identical)
    if (stddev === 0) continue;

    for (const point of series.points) {
      const deviation = Math.abs(point.value - mean) / stddev;
      if (deviation >= sigmaThreshold) {
        // Correlate with events in +/- 5 min window
        const correlatedEvent = findCorrelatedEvent(point.timestamp, events);

        anomalies.push({
          timestamp: new Date(point.timestamp).toISOString(),
          metric: series.key,
          value: point.value.toFixed(4),
          baseline: mean.toFixed(4),
          deviation_sigma: deviation.toFixed(2),
          correlated_event: correlatedEvent,
        });
      }
    }
  }

  // Sort by deviation_sigma descending (most anomalous first)
  anomalies.sort((a, b) => parseFloat(b.deviation_sigma) - parseFloat(a.deviation_sigma));

  // Truncate to max results
  const maxResults = getMaxResults(detail);
  const shownAnomalies = anomalies.slice(0, maxResults);

  // Build CSV
  const headers = ["timestamp", "metric", "value", "baseline", "deviation_sigma", "correlated_event"];
  const csv = formatCSV(headers, shownAnomalies as unknown as Record<string, string>[]);

  // Build output
  let content = `# detect_anomalies response\n\n`;
  content += `## ${service} (${env}) — ${timeframe}, sensitivity=${sensitivity} (${sigmaThreshold}σ)\n\n`;

  if (anomalies.length === 0) {
    content += `No anomalies detected above ${sigmaThreshold}σ threshold.\n`;
  } else {
    content += csv;
  }

  // Hints (factual only — INV-S008)
  const hints: string[] = [];

  hints.push(`${anomalies.length} anomaly(ies) detected above ${sigmaThreshold}σ threshold`);

  if (anomalies.length > maxResults) {
    hints.push(`Showing ${shownAnomalies.length} of ${anomalies.length} anomalies`);
  }

  // Count anomalies per metric
  const anomalyCountByMetric = new Map<string, number>();
  for (const a of anomalies) {
    anomalyCountByMetric.set(a.metric, (anomalyCountByMetric.get(a.metric) ?? 0) + 1);
  }
  for (const [metric, count] of anomalyCountByMetric) {
    hints.push(`${metric}: ${count} anomalous point(s)`);
  }

  // Count correlated events
  const correlatedCount = anomalies.filter((a) => a.correlated_event !== "none").length;
  if (correlatedCount > 0) {
    hints.push(`${correlatedCount} anomaly(ies) have events within ${TEMPORAL_CORRELATION_WINDOW_MS / 60_000}min window`);
  }

  // Metrics scanned
  const scannedMetrics = metricSeries.map((s) => s.key).join(", ");
  hints.push(`Metrics scanned: ${scannedMetrics}`);

  // Data points analyzed
  hints.push(`${totalPoints} data point(s) analyzed across ${metricSeries.length} metric(s)`);

  // Track degraded APIs
  const degraded: string[] = [];
  if (metricsResults.status === "rejected") degraded.push("Metrics API unavailable");
  if (eventsResult.status === "rejected") degraded.push("Events API unavailable — no event correlation");
  if (metricsResults.status === "fulfilled") {
    const innerResults = metricsResults.value;
    for (let i = 0; i < metricQueries.length; i++) {
      if (innerResults[i]!.status === "rejected") {
        degraded.push(`${metricQueries[i]!.key} metric unavailable`);
      }
    }
  }
  for (const d of degraded) {
    hints.push(`Partial data: ${d}`);
  }

  content += `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;

  // Token budget enforcement
  const budget = getTokenBudget(detail, ctx.env);
  const { content: finalContent, pagination } = enforceTokenBudget(
    content,
    budget,
    anomalies.length,
    shownAnomalies.length,
    0,
  );

  return { content: finalContent, hints, pagination };
};

// --- Helpers ---

function extractTimeSeries(raw: unknown): TimeSeriesPoint[] {
  const data = raw as { series?: Array<{ pointlist?: Array<[number, number]> }> };
  const points = data?.series?.[0]?.pointlist;
  if (!points || points.length === 0) return [];

  return points
    .filter(([ts, val]) => ts != null && val != null)
    .map(([ts, val]) => ({
      timestamp: ts!, // Datadog pointlist timestamps are already in ms
      value: val!,
    }));
}

function findCorrelatedEvent(
  anomalyTimestamp: number,
  events: EventRecord[],
): string {
  // Find the closest event within the ±5min correlation window
  let closest: EventRecord | null = null;
  let closestDelta = Infinity;

  for (const event of events) {
    const delta = Math.abs(event.timestamp - anomalyTimestamp);
    if (delta <= TEMPORAL_CORRELATION_WINDOW_MS && delta < closestDelta) {
      closest = event;
      closestDelta = delta;
    }
  }

  if (!closest) return "none";

  const deltaMin = (closestDelta / 60_000).toFixed(1);
  const direction = closest.timestamp >= anomalyTimestamp ? "after" : "before";
  // Truncate long descriptions to keep CSV manageable
  const desc = closest.description.length > 80
    ? closest.description.slice(0, 77) + "..."
    : closest.description;
  return `${desc} (${deltaMin}min ${direction})`;
}
