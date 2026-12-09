// Shared zod input fragments + window resolution for Stripe incident tools.
import { z } from "zod";
import type { TimeWindow } from "@hugr-datadog/shared/incident";

export const windowFields = {
  window_end: z.number().int().positive().optional().describe("Window end, epoch SECONDS. Default: now."),
  window_hours: z.number().positive().max(720).default(24).describe("Analysis window length in hours. Default 24."),
  baseline_days: z.number().positive().max(90).default(7).describe("Trailing baseline length in days, immediately before the window. Default 7."),
  bucket_minutes: z.number().int().min(1).max(1440).default(15).describe("Bucket size for time alignment/joins. Default 15."),
  tolerance_buckets: z.number().int().min(0).max(12).default(1).describe("Join slack (buckets each side) for retry delays/clock skew. Default 1."),
  max_pages: z.number().int().min(1).max(50).default(10).describe("Max Stripe list pages (100 objects each) per source. Default 10."),
};

export const edgeFields = (defaultPaths: string[]) => ({
  cf_zone_tag: z.string().min(8).max(64).optional().describe("Cloudflare zone tag (zone id). Omit => edge join skipped (degraded)."),
  cf_paths: z.array(z.string().max(256)).max(20).default(defaultPaths).describe(`Path prefixes to watch at the edge. Default ${defaultPaths.join(", ")}.`),
  cf_hosts: z.array(z.string().max(256)).max(20).optional().describe("Restrict edge analytics to these hostnames."),
  edge_min_error_rate: z.number().min(0).max(1).default(0.02).describe("Min 5xx rate for an edge bucket to be anomalous. Default 0.02."),
  edge_min_errors: z.number().int().min(1).default(5).describe("Min 5xx count for an edge bucket to be anomalous. Default 5."),
});

export const ddFields = {
  dd_metric_query: z.string().max(1000).optional().describe("Datadog metric query for app errors, e.g. sum:trace.rack.request.errors{service:billing}.as_count()"),
  dd_log_query: z.string().max(1000).optional().describe("Datadog log query used when no metric query, e.g. service:billing status:error"),
};

export interface ResolvedWindows {
  window: TimeWindow;
  baseline: TimeWindow;
  bucketSec: number;
}

export function resolveWindows(
  i: { window_end?: number | undefined; window_hours: number; baseline_days: number; bucket_minutes: number },
  nowMs: number,
): ResolvedWindows {
  const end = i.window_end ?? Math.floor(nowMs / 1000);
  const bucketSec = i.bucket_minutes * 60;
  const start = end - Math.round(i.window_hours * 3600);
  const baselineStart = start - Math.round(i.baseline_days * 86400);
  return { window: { start, end }, baseline: { start: baselineStart, end: start }, bucketSec };
}
