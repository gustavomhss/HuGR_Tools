// Infra signals shared by all incident tools: Cloudflare edge 5xx and Datadog app errors,
// bucket-aligned to the tool's window and flagged with robust (median/MAD) anomaly rules.
import type { SourceSpec } from "./sources.js";
import type { TimeWindow } from "./types.js";
import { flaggedRanges, sum } from "./stats.js";
import { robustFlags } from "./join.js";
import type { CloudflareEdgeClient, EdgeTimeline } from "./edge-client.js";
import type { AppTimeline, DatadogSignalsClient } from "./app-client.js";

export interface InfraSignal {
  source: "cloudflare" | "datadog";
  label: string;
  bucketSec: number;
  starts: number[];
  /** Error counts per bucket (edge 5xx, or app error metric/log count). */
  values: number[];
  flagged: boolean[];
  episodes: Array<[number, number]>;
  onsetTs: number | null;
  peak: { ts: number; value: number };
  total: number;
  edge?: EdgeTimeline;
  app?: AppTimeline;
}

export interface EdgeSignalConfig {
  zoneTag?: string;
  paths?: string[];
  hosts?: string[];
  /** Minimum 5xx rate for a bucket to be flagged. Default 0.02. */
  minErrRate?: number;
  /** Minimum 5xx count for a bucket to be flagged. Default 5. */
  minErrors?: number;
}

export interface AppSignalConfig {
  metricQuery?: string;
  logQuery?: string;
  agg?: "sum" | "max" | "avg";
  /** Minimum value for a bucket to be flagged. Default 1. */
  floor?: number;
}

function finish(sig: Omit<InfraSignal, "episodes" | "onsetTs" | "peak" | "total">): InfraSignal {
  let peak = 0;
  sig.values.forEach((v, i) => {
    if (v > (sig.values[peak] ?? 0)) peak = i;
  });
  const first = sig.flagged.indexOf(true);
  return {
    ...sig,
    episodes: flaggedRanges(sig.flagged, sig.starts, sig.bucketSec),
    onsetTs: first >= 0 ? (sig.starts[first] ?? null) : null,
    peak: { ts: sig.starts[peak] ?? 0, value: sig.values[peak] ?? 0 },
    total: sum(sig.values),
  };
}

export function edgeSignalFromTimeline(t: EdgeTimeline, cfg: EdgeSignalConfig): InfraSignal {
  const minRate = cfg.minErrRate ?? 0.02;
  const minErr = cfg.minErrors ?? 5;
  const rateFlags = robustFlags(t.errRate, { floor: minRate, z: 3, ratio: 2 });
  const flagged = rateFlags.map((f, i) => f && (t.err5xx[i] ?? 0) >= minErr);
  return finish({
    source: "cloudflare",
    label: `edge 5xx${cfg.paths?.length ? ` on ${cfg.paths.join(",")}` : ""}`,
    bucketSec: t.bucketSec,
    starts: t.starts,
    values: t.err5xx,
    flagged,
    edge: t,
  });
}

export function appSignalFromTimeline(t: AppTimeline, cfg: AppSignalConfig): InfraSignal {
  const flagged = robustFlags(t.values, { floor: cfg.floor ?? 1, z: 3, ratio: 2 });
  return finish({
    source: "datadog",
    label: `app errors (${t.source}: ${t.query})`,
    bucketSec: t.bucketSec,
    starts: t.starts,
    values: t.values,
    flagged,
    app: t,
  });
}

export function edgeSource(
  client: CloudflareEdgeClient | undefined,
  cfg: EdgeSignalConfig,
  w: TimeWindow,
  bucketSec: number,
  impact = "no edge 5xx join; edge-caused share cannot be computed",
): SourceSpec<InfraSignal> {
  const zoneTag = cfg.zoneTag;
  return {
    required: false,
    impact,
    run:
      client && zoneTag
        ? async () => edgeSignalFromTimeline(await client.edgeTimeline({ zoneTag, window: w, paths: cfg.paths, hosts: cfg.hosts }, bucketSec), cfg)
        : null,
  };
}

export function appSource(
  client: DatadogSignalsClient | undefined,
  cfg: AppSignalConfig,
  w: TimeWindow,
  bucketSec: number,
  impact = "no app/APM error join; origin-side failures invisible",
): SourceSpec<InfraSignal> {
  const q = cfg.metricQuery ?? cfg.logQuery;
  return {
    required: false,
    impact,
    run:
      client && q
        ? async () =>
            appSignalFromTimeline(
              cfg.metricQuery
                ? await client.metricTimeline(cfg.metricQuery, w, bucketSec, cfg.agg ?? "sum")
                : await client.logTimeline(q, w, bucketSec),
              cfg,
            )
        : null,
  };
}

/** Combine available signals: union of flags, summed values (normalized per source). */
export function combineSignals(signals: Array<InfraSignal | undefined>): { flagged: boolean[]; values: number[]; sources: string[] } | null {
  const present = signals.filter((s): s is InfraSignal => s !== undefined);
  const first = present[0];
  if (!first) return null;
  const n = first.values.length;
  const flagged = new Array<boolean>(n).fill(false);
  const values = new Array<number>(n).fill(0);
  for (const s of present) {
    const max = Math.max(...s.values, 1e-9);
    for (let i = 0; i < n; i++) {
      if (s.flagged[i]) flagged[i] = true;
      values[i] = (values[i] ?? 0) + (s.values[i] ?? 0) / max;
    }
  }
  return { flagged, values, sources: present.map((s) => s.source) };
}

/** Earliest onset among signals (the "infra onset"). */
export function earliestOnset(signals: Array<InfraSignal | undefined>): { ts: number; source: string } | null {
  let best: { ts: number; source: string } | null = null;
  for (const s of signals) if (s?.onsetTs != null && (best === null || s.onsetTs < best.ts)) best = { ts: s.onsetTs, source: s.source };
  return best;
}
