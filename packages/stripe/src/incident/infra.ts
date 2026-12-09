// Infra join for Stripe tools: business series × (Cloudflare edge, Datadog app) signals.
import type { InfraSignal } from "@hugr-datadog/shared/incident";
import { combineSignals, earliestOnset } from "@hugr-datadog/shared/incident";
import type { JoinStats } from "@hugr-datadog/shared/incident";
import { flaggedRanges, iso, joinSeries, joinStrength, topN } from "@hugr-datadog/shared/incident";

export interface SourceJoin extends JoinStats {
  strength: number;
  label: string;
  onset: string | null;
  peak: { at: string | null; value: number };
  total_errors: number;
  top_paths?: Array<{ path: string; err5xx: number; requests: number; error_rate: number }>;
  top_statuses?: Array<[string, number]>;
}

export interface InfraJoin {
  available: boolean;
  sources: string[];
  per_source: Record<string, SourceJoin>;
  combined: (JoinStats & { strength: number }) | null;
  /** Union of flagged episodes [startSec, endSec). */
  episodes: Array<[number, number]>;
  infra_onset: { ts: number; at: string | null; source: string } | null;
}

export function topEdgePaths(sig: InfraSignal, n = 3): SourceJoin["top_paths"] {
  const byPath = sig.edge?.byPath ?? {};
  return Object.entries(byPath)
    .filter(([, v]) => v.err5xx > 0)
    .sort((a, b) => b[1].err5xx - a[1].err5xx)
    .slice(0, n)
    .map(([path, v]) => ({ path, err5xx: v.err5xx, requests: v.requests, error_rate: Math.round((v.err5xx / Math.max(1, v.requests)) * 1000) / 1000 }));
}

export function joinInfra(
  events: number[],
  signals: Array<InfraSignal | undefined>,
  starts: number[],
  bucketSec: number,
  tolerance: number,
): InfraJoin {
  const per: Record<string, SourceJoin> = {};
  for (const s of signals) {
    if (!s) continue;
    const j = joinSeries(events, s.values, s.flagged, starts, bucketSec, tolerance);
    per[s.source] = {
      ...j,
      strength: joinStrength(j),
      label: s.label,
      onset: iso(s.onsetTs),
      peak: { at: iso(s.peak.ts), value: s.peak.value },
      total_errors: Math.round(s.total),
      ...(s.edge ? { top_paths: topEdgePaths(s), top_statuses: topN(s.edge.byStatus, 4) } : {}),
    };
  }
  const comb = combineSignals(signals);
  const combined = comb ? joinSeries(events, comb.values, comb.flagged, starts, bucketSec, tolerance) : null;
  const onset = earliestOnset(signals);
  return {
    available: comb !== null,
    sources: comb?.sources ?? [],
    per_source: per,
    combined: combined ? { ...combined, strength: joinStrength(combined) } : null,
    episodes: comb ? flaggedRanges(comb.flagged, starts, bucketSec) : [],
    infra_onset: onset ? { ts: onset.ts, at: iso(onset.ts), source: onset.source } : null,
  };
}

/** Is `ts` inside any episode, with `tolSec` slack? */
export function inEpisodes(ts: number, episodes: Array<[number, number]>, tolSec: number): boolean {
  return episodes.some(([s, e]) => ts >= s - tolSec && ts < e + tolSec);
}

/** Longest episode, for the decision sentence. */
export function mainEpisode(episodes: Array<[number, number]>): [number, number] | null {
  let best: [number, number] | null = null;
  for (const e of episodes) if (!best || e[1] - e[0] > best[1] - best[0]) best = e;
  return best;
}

export function infraLabel(j: InfraJoin): string {
  const cf = j.per_source.cloudflare;
  const path = cf?.top_paths?.[0]?.path;
  if (cf && j.sources.includes("cloudflare")) return `Cloudflare 5xx burst${path ? ` on ${path}` : ""}`;
  if (j.sources.includes("datadog")) return "Datadog app-error burst";
  return "infra error burst";
}
