// Cross-system join primitives — put series from different providers on one
// time grid and measure whether they move together (and who leads).

import type { Point } from "./onset.js";

/**
 * Floor a timestamp to a bucket boundary.
 * @param t epoch ms
 * @param bucketMs bucket width
 * @returns bucket start
 */
export const bucketOf = (t: number, bucketMs: number): number => Math.floor(t / bucketMs) * bucketMs;

/**
 * Sum raw timestamped values into fixed buckets.
 * @param items timestamped items (`v` defaults to 1, i.e. a count)
 * @param bucketMs bucket width
 * @returns sorted points
 */
export function bucketize(items: Array<{ t: number; v?: number }>, bucketMs: number): Point[] {
  const m = new Map<number, number>();
  for (const it of items) {
    if (!Number.isFinite(it.t)) continue;
    const b = bucketOf(it.t, bucketMs);
    m.set(b, (m.get(b) ?? 0) + (it.v ?? 1));
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([t, v]) => ({ t, v }));
}

/**
 * Re-bucket and zero-fill a series over [from, to) so series from different systems share an index.
 * @param series input points (any bucket width)
 * @param from window start (epoch ms)
 * @param to window end (epoch ms, exclusive)
 * @param bucketMs target bucket width
 * @returns dense series, one point per bucket
 */
export function densify(series: Point[], from: number, to: number, bucketMs: number): Point[] {
  const m = new Map<number, number>();
  for (const p of series) {
    if (!Number.isFinite(p.t) || !Number.isFinite(p.v)) continue;
    const b = bucketOf(p.t, bucketMs);
    m.set(b, (m.get(b) ?? 0) + p.v);
  }
  const out: Point[] = [];
  const maxBuckets = 2_000; // hard cap: a bad window must never allocate unbounded arrays
  for (let t = bucketOf(from, bucketMs); t < to && out.length < maxBuckets; t += bucketMs) {
    out.push({ t, v: m.get(t) ?? 0 });
  }
  return out;
}

/**
 * Pearson correlation coefficient.
 * @returns r in [-1, 1], or null with < 3 points or zero variance on either side
 */
export function pearson(a: number[], b: number[]): number | null {
  const n = Math.min(a.length, b.length);
  if (n < 3) return null;
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i++) { sa += a[i]!; sb += b[i]!; }
  const ma = sa / n;
  const mb = sb / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i]! - ma;
    const y = b[i]! - mb;
    num += x * y; da += x * x; db += y * y;
  }
  if (da === 0 || db === 0) return null;
  return num / Math.sqrt(da * db);
}

/**
 * Best lagged correlation of `b` relative to `a`, in bucket steps.
 * Positive lag ⇒ `b` trails `a` (a leads).
 * @param maxLag maximum lag tried in either direction
 * @returns `{ lag, r }` with the highest r, or null when nothing correlates
 */
export function bestLag(a: number[], b: number[], maxLag = 6): { lag: number; r: number } | null {
  let best: { lag: number; r: number } | null = null;
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const xa: number[] = [];
    const xb: number[] = [];
    for (let i = 0; i < a.length; i++) {
      const j = i + lag;
      if (j < 0 || j >= b.length) continue;
      xa.push(a[i]!);
      xb.push(b[j]!);
    }
    const r = pearson(xa, xb);
    if (r !== null && (best === null || r > best.r + 1e-9 || (Math.abs(r - best.r) <= 1e-9 && Math.abs(lag) < Math.abs(best.lag)))) {
      best = { lag, r: Math.round(r * 1000) / 1000 };
    }
  }
  return best;
}

/**
 * Top-N values by frequency.
 * @returns value, count and share of the non-empty total
 */
export function topCounts(values: Array<string | undefined | null>, n = 5): Array<{ value: string; count: number; share: number }> {
  const m = new Map<string, number>();
  let total = 0;
  for (const v of values) {
    if (v === undefined || v === null || v === "") continue;
    m.set(v, (m.get(v) ?? 0) + 1);
    total++;
  }
  return [...m.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([value, count]) => ({ value, count, share: total ? Math.round((count / total) * 1000) / 1000 : 0 }));
}

/**
 * Sum of a series' values.
 */
export const sumSeries = (s: Point[]): number => s.reduce((a, p) => a + (Number.isFinite(p.v) ? p.v : 0), 0);
