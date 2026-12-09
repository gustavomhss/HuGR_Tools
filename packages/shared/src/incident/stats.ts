// Time-series statistics used for onset detection and cross-system joins.
import type { TimeWindow } from "./types.js";

export const sum = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0);
export const mean = (xs: readonly number[]): number => (xs.length ? sum(xs) / xs.length : 0);

export function stddev(xs: readonly number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(sum(xs.map((x) => (x - m) ** 2)) / (xs.length - 1));
}

export function round(x: number, digits = 2): number {
  const f = 10 ** digits;
  return Math.round(x * f) / f;
}

export const clamp01 = (x: number): number => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
export const safeDiv = (a: number, b: number): number => (b === 0 ? 0 : a / b);

/** Number of buckets of `bucketSec` covering the window. */
export function bucketCount(w: TimeWindow, bucketSec: number): number {
  return Math.max(1, Math.ceil((w.end - w.start) / bucketSec));
}

/** Bucket start timestamps (epoch seconds). */
export function bucketStarts(w: TimeWindow, bucketSec: number): number[] {
  return Array.from({ length: bucketCount(w, bucketSec) }, (_, i) => w.start + i * bucketSec);
}

export function bucketIndex(ts: number, w: TimeWindow, bucketSec: number): number {
  if (ts < w.start || ts >= w.end) return -1;
  return Math.floor((ts - w.start) / bucketSec);
}

/** Count (or sum `weight`) of items per bucket. */
export function bucketize<T>(
  items: readonly T[],
  ts: (t: T) => number,
  w: TimeWindow,
  bucketSec: number,
  weight: (t: T) => number = () => 1,
): number[] {
  const out = new Array<number>(bucketCount(w, bucketSec)).fill(0);
  for (const it of items) {
    const i = bucketIndex(ts(it), w, bucketSec);
    if (i >= 0 && i < out.length) out[i] = (out[i] ?? 0) + weight(it);
  }
  return out;
}

export interface Baseline {
  mean: number;
  std: number;
  buckets: number;
}

/**
 * Baseline of per-bucket counts. Std is floored with the Poisson approximation
 * sqrt(mean) and 1 so sparse baselines don't produce infinite z-scores.
 */
export function baselineOf(counts: readonly number[]): Baseline {
  const m = mean(counts);
  return { mean: m, std: Math.max(stddev(counts), Math.sqrt(m), 1), buckets: counts.length };
}

export const zScore = (x: number, b: Baseline): number => (x - b.mean) / b.std;

/** Ratios are capped for display; ≥ MAX_RATIO means "from ~zero". */
export const MAX_RATIO = 100;

export interface OnsetOptions {
  /** z threshold a bucket must exceed. Default 3. */
  z?: number;
  /** Minimum absolute count in the bucket. Default 3. */
  minCount?: number;
  /** Minimum ratio vs baseline mean. Default 2. */
  minRatio?: number;
  /** Require this many consecutive anomalous buckets (sustained onset). Default 1. */
  sustain?: number;
}

export interface Onset {
  index: number;
  ts: number;
  value: number;
  z: number;
  ratio: number;
  peakIndex: number;
  peakTs: number;
  peakValue: number;
  /** Last anomalous bucket end (epoch s) — end of the episode. */
  endTs: number;
}

/** First bucket exceeding baseline by z AND ratio AND minCount (sustained). null if none. */
export function detectOnset(
  counts: readonly number[],
  starts: readonly number[],
  base: Baseline,
  bucketSec: number,
  opts: OnsetOptions = {},
): Onset | null {
  const zt = opts.z ?? 3;
  const minCount = opts.minCount ?? 3;
  const minRatio = opts.minRatio ?? 2;
  const sustain = Math.max(1, opts.sustain ?? 1);
  // Ratio denominator floored at one event per baseline span so an empty baseline doesn't explode.
  const denom = Math.max(base.mean, 1 / Math.max(base.buckets, 1));
  const anomalous = counts.map((c) => c >= minCount && zScore(c, base) >= zt && c >= minRatio * denom);
  for (let i = 0; i < counts.length; i++) {
    let ok = true;
    for (let k = 0; k < sustain; k++) if (!anomalous[i + k]) ok = false;
    if (!ok) continue;
    let end = i;
    while (anomalous[end + 1]) end++;
    let peak = i;
    for (let j = i; j <= end; j++) if ((counts[j] ?? 0) > (counts[peak] ?? 0)) peak = j;
    const value = counts[i] ?? 0;
    return {
      index: i,
      ts: starts[i] ?? 0,
      value,
      z: round(zScore(value, base)),
      ratio: Math.min(MAX_RATIO, round(safeDiv(value, denom), 1)),
      peakIndex: peak,
      peakTs: starts[peak] ?? 0,
      peakValue: counts[peak] ?? 0,
      endTs: (starts[end] ?? 0) + bucketSec,
    };
  }
  return null;
}

/** Boolean mask of anomalous buckets (rate or count vs baseline). */
export function anomalyMask(counts: readonly number[], base: Baseline, z = 3, minCount = 1): boolean[] {
  return counts.map((c) => c >= minCount && zScore(c, base) >= z);
}

/** Pearson correlation; 0 when either series is constant. */
export function pearson(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  if (n < 3) return 0;
  const xa = a.slice(0, n);
  const xb = b.slice(0, n);
  const ma = mean(xa);
  const mb = mean(xb);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = (xa[i] ?? 0) - ma;
    const y = (xb[i] ?? 0) - mb;
    num += x * y;
    da += x * x;
    db += y * y;
  }
  return da === 0 || db === 0 ? 0 : num / Math.sqrt(da * db);
}

/**
 * Best lag (in buckets) of `effect` vs `cause` within ±maxLag.
 * Positive lag = effect trails cause (cause leads).
 */
export function bestLag(cause: readonly number[], effect: readonly number[], maxLag = 6): { lag: number; r: number } {
  let best = { lag: 0, r: pearson(cause, effect) };
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    if (lag === 0) continue;
    const c = lag > 0 ? cause.slice(0, cause.length - lag) : cause.slice(-lag);
    const e = lag > 0 ? effect.slice(lag) : effect.slice(0, effect.length + lag);
    const r = pearson(c, e);
    if (r > best.r + 0.02) best = { lag, r };
  }
  return { lag: best.lag, r: round(best.r, 3) };
}

/** Dilate a boolean mask by `k` buckets on each side (tolerates clock skew / retry delay). */
export function dilate(mask: readonly boolean[], k: number): boolean[] {
  return mask.map((_, i) => {
    for (let j = Math.max(0, i - k); j <= Math.min(mask.length - 1, i + k); j++) if (mask[j]) return true;
    return false;
  });
}

export interface OverlapStats {
  /** Share of event mass that falls in flagged buckets. */
  overlap_share: number;
  /** Share of buckets flagged. */
  flagged_bucket_share: number;
  /** overlap_share / flagged_bucket_share — >1 means events concentrate in flagged buckets. */
  lift: number;
  events_in_flagged: number;
  events_total: number;
}

export function overlap(events: readonly number[], flagged: readonly boolean[]): OverlapStats {
  const total = sum(events);
  const inFlag = sum(events.map((e, i) => (flagged[i] ? e : 0)));
  const flaggedShare = safeDiv(flagged.filter(Boolean).length, flagged.length);
  const share = safeDiv(inFlag, total);
  return {
    overlap_share: round(share, 3),
    flagged_bucket_share: round(flaggedShare, 3),
    lift: round(safeDiv(share, flaggedShare), 2),
    events_in_flagged: inFlag,
    events_total: total,
  };
}

/** Contiguous flagged ranges, as [startTs, endTs) pairs. */
export function flaggedRanges(mask: readonly boolean[], starts: readonly number[], bucketSec: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let open: number | null = null;
  mask.forEach((m, i) => {
    if (m && open === null) open = starts[i] ?? 0;
    if (!m && open !== null) {
      out.push([open, starts[i] ?? 0]);
      open = null;
    }
  });
  if (open !== null) out.push([open, (starts[starts.length - 1] ?? 0) + bucketSec]);
  return out;
}

/** Beta-binomial smoothed rate: (successes + prior*k) / (n + k). */
export function smoothedRate(successes: number, n: number, prior: number, k = 5): number {
  return (successes + prior * k) / (n + k);
}
