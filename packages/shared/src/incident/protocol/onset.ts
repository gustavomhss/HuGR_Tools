// Onset detection — "when did it start, relative to baseline?"
// Ported from the hugr incident scratch core and hardened for Workers (no Node deps).

/** One bucketed observation. `t` is epoch ms. */
export interface Point {
  t: number;
  v: number;
}

export interface OnsetOptions {
  /** Boundary between baseline and incident window (epoch ms). Points before = baseline. */
  splitAt: number;
  /** Sigma multiplier. Default 3. */
  k?: number;
  /** Consecutive buckets beyond threshold required. Default 2 (1 if the incident window has < 4 points). */
  minConsecutive?: number;
  /** Absolute floor for the threshold spread so a flat-zero baseline does not fire on noise. */
  minAbsoluteDelta?: number;
  /** "down" detects drops (traffic collapse, success-rate dips). Default "up". */
  direction?: "up" | "down";
}

export interface OnsetResult {
  detected: boolean;
  onset_at: string | null;
  baseline_mean: number | null;
  baseline_std: number | null;
  threshold: number | null;
  peak_value: number | null;
  peak_at: string | null;
  incident_mean: number | null;
  /** (incident_mean - baseline_mean) / baseline_mean; null when the baseline is 0 or unknown. */
  delta_pct: number | null;
  baseline_points: number;
  incident_points: number;
  method: string;
}

/**
 * Sample mean and standard deviation (n-1).
 * @param xs values
 * @returns `{ mean, std }`; both 0 for an empty input
 */
export function meanStd(xs: number[]): { mean: number; std: number } {
  if (xs.length === 0) return { mean: 0, std: 0 };
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const variance = xs.length > 1 ? xs.reduce((a, b) => a + (b - mean) ** 2, 0) / (xs.length - 1) : 0;
  return { mean, std: Math.sqrt(variance) };
}

/**
 * An "unknown" onset, used when a signal is missing.
 * @param method label explaining why there is no onset
 * @returns an OnsetResult with `detected: false`
 */
export function emptyOnset(method = "no-data"): OnsetResult {
  return {
    detected: false, onset_at: null, baseline_mean: null, baseline_std: null, threshold: null,
    peak_value: null, peak_at: null, incident_mean: null, delta_pct: null,
    baseline_points: 0, incident_points: 0, method,
  };
}

/**
 * Baseline-vs-incident onset: the first incident-window bucket beyond
 * `baseline_mean ± max(k·σ, floor)` for `minConsecutive` consecutive buckets.
 * @param series bucketed points (any order; non-finite values are ignored)
 * @param opts split point, sigma multiplier, direction and floors
 * @returns onset instant, baseline stats, peak and relative change
 */
export function detectOnset(series: Point[], opts: OnsetOptions): OnsetResult {
  const k = opts.k ?? 3;
  const dir = opts.direction ?? "up";
  const pts = series.filter((p) => Number.isFinite(p.v) && Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
  const base = pts.filter((p) => p.t < opts.splitAt);
  const inc = pts.filter((p) => p.t >= opts.splitAt);
  const method = `mean${dir === "up" ? "+" : "-"}${k}σ (baseline n=${base.length})`;
  if (inc.length === 0) return { ...emptyOnset(method), baseline_points: base.length };

  const { mean, std } = meanStd(base.map((p) => p.v));
  const floor = opts.minAbsoluteDelta ?? (mean === 0 ? 1 : Math.abs(mean) * 0.1);
  const spread = Math.max(k * std, floor);
  const threshold = dir === "up" ? mean + spread : mean - spread;
  const beyond = (v: number): boolean => (dir === "up" ? v > threshold : v < threshold);
  const need = Math.max(1, opts.minConsecutive ?? (inc.length < 4 ? 1 : 2));

  let onsetIdx = -1;
  for (let i = 0; i + need <= inc.length && onsetIdx < 0; i++) {
    let ok = true;
    for (let j = 0; j < need && ok; j++) ok = beyond(inc[i + j]!.v);
    if (ok) onsetIdx = i;
  }
  const peak = inc.reduce((a, b) => (dir === "up" ? (b.v > a.v ? b : a) : b.v < a.v ? b : a));
  const incMean = meanStd(inc.map((p) => p.v)).mean;
  const known = base.length > 0;
  return {
    detected: onsetIdx >= 0,
    onset_at: onsetIdx >= 0 ? new Date(inc[onsetIdx]!.t).toISOString() : null,
    baseline_mean: known ? round(mean) : null,
    baseline_std: known ? round(std) : null,
    threshold: known ? round(threshold) : null,
    peak_value: round(peak.v),
    peak_at: new Date(peak.t).toISOString(),
    incident_mean: round(incMean),
    delta_pct: known && mean !== 0 ? round((incMean - mean) / Math.abs(mean)) : null,
    baseline_points: base.length,
    incident_points: inc.length,
    method,
  };
}

/**
 * Earliest detected onset among several named signals — "who moved first".
 * @param named signal name + onset pairs
 * @returns the earliest detected entry, or null when none detected
 */
export function earliestOnset(
  named: Array<{ name: string; onset: OnsetResult }>,
): { name: string; onset: OnsetResult } | null {
  const hits = named.filter((n) => n.onset.detected && n.onset.onset_at !== null);
  if (hits.length === 0) return null;
  return hits.reduce((a, b) => (Date.parse(b.onset.onset_at!) < Date.parse(a.onset.onset_at!) ? b : a));
}

/**
 * Minutes from `a` to `b` (b − a), 1 decimal; null-safe.
 * @param a ISO string or epoch ms
 * @param b ISO string or epoch ms
 * @returns signed minutes, or null if either side is missing/unparseable
 */
export function minutesBetween(a: string | number | null | undefined, b: string | number | null | undefined): number | null {
  if (a === null || a === undefined || b === null || b === undefined) return null;
  const ta = typeof a === "number" ? a : Date.parse(a);
  const tb = typeof b === "number" ? b : Date.parse(b);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return null;
  return Math.round(((tb - ta) / 60_000) * 10) / 10;
}

function round(x: number): number {
  return Math.round(x * 1000) / 1000;
}
