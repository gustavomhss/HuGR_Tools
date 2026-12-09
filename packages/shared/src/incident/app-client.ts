// Datadog client for incident tools: v1 metrics query + v2 logs search → bucketed app-error timelines.
// Built on @hugr/kernel BaseHttpClient (retry + circuit breaker, global fetch). Read-only.
// Credentials arrive per request via DD-API-KEY / DD-APPLICATION-KEY / DD-SITE headers (BYOK).
import { BaseHttpClient } from "@hugr/kernel/http";
import type { RetryPolicy } from "@hugr/kernel/http";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import { bucketCount, bucketIndex, bucketStarts } from "./stats.js";
import type { TimeWindow } from "./types.js";

export interface DatadogSignalsConfig {
  apiKey: string;
  appKey: string;
  /** e.g. datadoghq.com, datadoghq.eu, us5.datadoghq.com. */
  site?: string | undefined;
  retry?: RetryPolicy;
}

export interface MetricSeries {
  metric?: string;
  scope?: string;
  pointlist: Array<[number, number | null]>;
}

export interface DatadogLog {
  id: string;
  attributes: { timestamp: string; status?: string; service?: string; message?: string; attributes?: Record<string, unknown> };
}

export interface AppTimeline {
  bucketSec: number;
  starts: number[];
  values: number[];
  source: "metric" | "logs";
  query: string;
  series: number;
  /** For log timelines: top services. */
  top?: Record<string, number>;
  truncated: boolean;
}

const SITE_RE = /^[a-z0-9.-]+\.[a-z]{2,}$/i;

export class DatadogSignalsClient extends BaseHttpClient {
  constructor(cfg: DatadogSignalsConfig) {
    if (!cfg.apiKey || !cfg.appKey) {
      throw new ToolExecutionError("auth_failed", "Missing Datadog API/application key.", "Send 'DD-API-KEY' and 'DD-APPLICATION-KEY' request headers.");
    }
    const site = cfg.site ?? "datadoghq.com";
    if (!SITE_RE.test(site)) {
      throw new ToolExecutionError("invalid_params", "Invalid DD-SITE header.", "Use a Datadog site such as datadoghq.com, datadoghq.eu or us5.datadoghq.com.");
    }
    super({
      baseUrl: `https://api.${site}`,
      headers: { "DD-API-KEY": cfg.apiKey, "DD-APPLICATION-KEY": cfg.appKey, "Content-Type": "application/json" },
      retry: cfg.retry ?? { maxRetries: 1, baseDelayMs: 300 },
    });
  }

  async queryMetrics(query: string, w: TimeWindow): Promise<MetricSeries[]> {
    const res = await this.get<{ status: string; error?: string; series?: MetricSeries[] }>("/api/v1/query", {
      query: { from: String(w.start), to: String(w.end), query },
    });
    if (res.status === "error") throw new Error(`Datadog query error: ${(res.error ?? "query error").slice(0, 200)}`);
    return res.series ?? [];
  }

  async searchLogs(query: string, w: TimeWindow, limit = 1000): Promise<{ logs: DatadogLog[]; truncated: boolean }> {
    const res = await this.post<{ data: DatadogLog[]; meta?: { page?: { after?: string } } }>("/api/v2/logs/events/search", {
      body: {
        filter: { query, from: new Date(w.start * 1000).toISOString(), to: new Date(w.end * 1000).toISOString() },
        page: { limit: Math.min(limit, 1000) },
        sort: "timestamp",
      },
    });
    return { logs: res.data ?? [], truncated: Boolean(res.meta?.page?.after) };
  }

  /** Metric query summed across series into buckets (per-bucket max of point sums when agg="max"). */
  async metricTimeline(query: string, w: TimeWindow, bucketSec: number, agg: "sum" | "max" | "avg" = "sum"): Promise<AppTimeline> {
    const series = await this.queryMetrics(query, w);
    const n = bucketCount(w, bucketSec);
    const values = new Array<number>(n).fill(0);
    const counts = new Array<number>(n).fill(0);
    for (const s of series) {
      for (const [ms, v] of s.pointlist) {
        if (v === null) continue;
        const i = bucketIndex(Math.floor(ms / 1000), w, bucketSec);
        if (i < 0) continue;
        if (agg === "max") values[i] = Math.max(values[i] ?? 0, v);
        else values[i] = (values[i] ?? 0) + v;
        counts[i] = (counts[i] ?? 0) + 1;
      }
    }
    if (agg === "avg") for (let i = 0; i < n; i++) values[i] = (counts[i] ?? 0) ? (values[i] ?? 0) / (counts[i] ?? 1) : 0;
    return { bucketSec, starts: bucketStarts(w, bucketSec), values, source: "metric", query, series: series.length, truncated: false };
  }

  /** Error-log counts per bucket (+ top services). */
  async logTimeline(query: string, w: TimeWindow, bucketSec: number): Promise<AppTimeline> {
    const { logs, truncated } = await this.searchLogs(query, w);
    const n = bucketCount(w, bucketSec);
    const values = new Array<number>(n).fill(0);
    const top: Record<string, number> = {};
    for (const l of logs) {
      const i = bucketIndex(Math.floor(Date.parse(l.attributes.timestamp) / 1000), w, bucketSec);
      if (i >= 0) values[i] = (values[i] ?? 0) + 1;
      const key = l.attributes.service ?? "unknown";
      top[key] = (top[key] ?? 0) + 1;
    }
    return { bucketSec, starts: bucketStarts(w, bucketSec), values, source: "logs", query, series: 1, top, truncated };
  }
}
