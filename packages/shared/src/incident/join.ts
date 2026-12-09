// Cross-system join: align a business event series (e.g. Stripe cancellations)
// with an infrastructure error series (Cloudflare 5xx, Datadog errors).
import { bestLag, dilate, flaggedRanges, overlap, pearson, round, safeDiv } from "./stats.js";

export function median(xs: readonly number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] ?? 0) : ((s[m - 1] ?? 0) + (s[m] ?? 0)) / 2;
}

export function mad(xs: readonly number[]): number {
  const m = median(xs);
  return median(xs.map((x) => Math.abs(x - m)));
}

export interface RobustFlagOptions {
  /** Robust z threshold ((x-median)/(1.4826·MAD)). Default 3. */
  z?: number;
  /** Must also be ≥ ratio × median. Default 2. */
  ratio?: number;
  /** Absolute floor below which a bucket is never flagged. */
  floor: number;
}

/**
 * Flags buckets that are anomalous relative to the series' own median.
 * Robust to the incident itself as long as it covers < 50% of the window.
 */
export function robustFlags(values: readonly number[], opts: RobustFlagOptions): boolean[] {
  const med = median(values);
  const scale = Math.max(1.4826 * mad(values), 1e-9);
  const z = opts.z ?? 3;
  const ratio = opts.ratio ?? 2;
  return values.map((v) => v >= opts.floor && v >= ratio * med && (v - med) / scale >= z);
}

export interface JoinStats {
  /** Share of business events inside flagged infra buckets (± tolerance). */
  overlap_share: number;
  /** overlap_share / share of time flagged. 1 = no relationship; >2 = strong concentration. */
  lift: number;
  flagged_bucket_share: number;
  events_in_flagged: number;
  events_total: number;
  /** Pearson r of the aligned series at lag 0. */
  pearson_r: number;
  /** Best lag (buckets) where infra leads business events (positive = infra first). */
  best_lag_buckets: number;
  best_lag_r: number;
  /** Flagged infra episodes as ISO ranges. */
  episodes: Array<{ start: string; end: string }>;
}

/**
 * @param events - business events per bucket
 * @param infra - infra metric per bucket (same alignment)
 * @param flagged - infra anomaly mask
 * @param tolerance - buckets of slack on each side (retry delay / clock skew)
 */
export function joinSeries(
  events: readonly number[],
  infra: readonly number[],
  flagged: readonly boolean[],
  starts: readonly number[],
  bucketSec: number,
  tolerance = 1,
  maxLag = 6,
): JoinStats {
  const dil = dilate(flagged, tolerance);
  const o = overlap(events, dil);
  const lag = bestLag(infra, events, maxLag);
  return {
    overlap_share: o.overlap_share,
    lift: o.lift,
    flagged_bucket_share: o.flagged_bucket_share,
    events_in_flagged: o.events_in_flagged,
    events_total: o.events_total,
    pearson_r: round(pearson(infra, events), 3),
    best_lag_buckets: lag.lag,
    best_lag_r: lag.r,
    episodes: flaggedRanges(flagged, starts, bucketSec).map(([s, e]) => ({
      start: new Date(s * 1000).toISOString(),
      end: new Date(e * 1000).toISOString(),
    })),
  };
}

/**
 * Join strength 0..1 combining overlap, lift and correlation:
 * 0.45·overlap + 0.30·min(1,(lift-1)/3) + 0.25·max(0,r_best)
 */
export function joinStrength(j: JoinStats): number {
  if (j.events_total === 0 || j.flagged_bucket_share === 0) return 0;
  const liftTerm = Math.min(1, Math.max(0, (j.lift - 1) / 3));
  return round(0.45 * j.overlap_share + 0.3 * liftTerm + 0.25 * Math.max(0, Math.max(j.best_lag_r, j.pearson_r)), 3);
}

/** Fraction of items (by timestamp) that fall inside any flagged episode (± tolSec). */
export function shareInEpisodes(tsList: readonly number[], episodes: Array<[number, number]>, tolSec: number): number {
  if (tsList.length === 0) return 0;
  const hit = tsList.filter((t) => episodes.some(([s, e]) => t >= s - tolSec && t < e + tolSec)).length;
  return safeDiv(hit, tsList.length);
}
