// Spike onset vs trailing baseline (falls back to an in-window robust baseline).
import type { Baseline, TimeWindow } from "@hugr-datadog/shared/incident";
import { MAX_RATIO, baselineOf, bucketize, bucketStarts, detectOnset, iso, mad, median, round, safeDiv } from "@hugr-datadog/shared/incident";

export interface OnsetResult {
  counts: number[];
  starts: number[];
  baseline: { source: "trailing" | "in_window_robust"; mean_per_bucket: number; std_per_bucket: number; buckets: number };
  /** (window events per hour) / (baseline events per hour). null without trailing baseline. */
  rate_ratio: number | null;
  onset: { at: string; ts: number; z: number; ratio: number; value: number; peak_at: string; peak_value: number; end_at: string } | null;
}

export function computeOnset(
  windowTs: number[],
  baselineTs: number[] | undefined,
  w: TimeWindow,
  b: TimeWindow,
  bucketSec: number,
  opts: { z: number; minCount?: number; ratio?: number },
): OnsetResult {
  const counts = bucketize(windowTs, (t) => t, w, bucketSec);
  const starts = bucketStarts(w, bucketSec);
  let base: Baseline;
  let source: OnsetResult["baseline"]["source"];
  let rateRatio: number | null = null;
  if (baselineTs) {
    base = baselineOf(bucketize(baselineTs, (t) => t, b, bucketSec));
    source = "trailing";
    const wh = (w.end - w.start) / 3600;
    const bh = (b.end - b.start) / 3600;
    rateRatio = Math.min(MAX_RATIO, round(safeDiv(windowTs.length / wh, Math.max(baselineTs.length, 0.5) / bh), 2));
  } else {
    const m = median(counts);
    base = { mean: m, std: Math.max(1.4826 * mad(counts), Math.sqrt(m), 1), buckets: counts.length };
    source = "in_window_robust";
  }
  const o = detectOnset(counts, starts, base, bucketSec, { z: opts.z, minCount: opts.minCount ?? 3, minRatio: opts.ratio ?? 2 });
  return {
    counts,
    starts,
    baseline: { source, mean_per_bucket: round(base.mean, 3), std_per_bucket: round(base.std, 3), buckets: base.buckets },
    rate_ratio: rateRatio,
    onset: o
      ? { at: iso(o.ts) ?? "", ts: o.ts, z: o.z, ratio: o.ratio, value: o.value, peak_at: iso(o.peakTs) ?? "", peak_value: o.peakValue, end_at: iso(o.endTs) ?? "" }
      : null,
  };
}
