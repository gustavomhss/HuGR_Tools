// Deploy ↔ error-onset attribution (before/after ratio × proximity) and helpers.
import type { InfraSignal } from "@hugr-datadog/shared/incident";
import type { VercelDeployment } from "../../incident/types.js";
import { iso, mean, round, safeDiv } from "@hugr-datadog/shared/incident";
import type { DeployAttribution, DeployRef } from "./types.js";

export const stateOf = (d: VercelDeployment): string => d.readyState ?? d.state ?? "UNKNOWN";
export const idOf = (d: VercelDeployment): string => d.uid ?? d.id ?? "";
/** Effective go-live time (s): ready ?? created. */
export const liveAt = (d: VercelDeployment): number => Math.floor((d.ready ?? d.created) / 1000);

export function ref(d: VercelDeployment): DeployRef {
  const m = d.meta ?? {};
  return {
    id: idOf(d),
    url: d.url,
    target: d.target ?? null,
    state: stateOf(d),
    created: iso(Math.floor(d.created / 1000)) ?? "",
    ready: d.ready ? iso(Math.floor(d.ready / 1000)) : null,
    sha: (m.githubCommitSha ?? m.gitlabCommitSha ?? m.bitbucketCommitSha ?? null)?.slice(0, 7) ?? null,
    branch: m.githubCommitRef ?? m.gitlabCommitRef ?? m.bitbucketCommitRef ?? null,
    message: (m.githubCommitMessage ?? m.gitlabCommitMessage ?? m.bitbucketCommitMessage ?? null)?.split("\n")[0]?.slice(0, 120) ?? null,
    author: m.githubCommitAuthorLogin ?? m.githubCommitAuthorName ?? d.creator?.username ?? null,
  };
}

/** Per-bucket error rate (edge 5xx/requests) or raw app errors. */
export function errorSeries(sig: InfraSignal): number[] {
  const e = sig.edge;
  return e ? e.errRate : sig.values;
}

function windowMean(series: number[], starts: number[], from: number, to: number): number {
  const vals = series.filter((_, i) => (starts[i] ?? 0) >= from && (starts[i] ?? 0) < to);
  return vals.length ? mean(vals) : 0;
}

/**
 * score = proximity × min(1, log2(max(ratio,1)) / 3)
 * proximity = 0 if errors began > 1 bucket BEFORE the deploy, else exp(−Δ / regression_window)
 * ratio = (after + ε) / (before + ε) with before/after = mean error over compare window
 */
export function attributeDeploys(
  deploys: VercelDeployment[],
  sig: InfraSignal,
  infraOnset: number | null,
  opts: { compareSec: number; regressionSec: number },
): DeployAttribution[] {
  const series = errorSeries(sig);
  const eps = sig.edge ? 0.001 : 0.5;
  return deploys
    .map((d) => {
      const t = liveAt(d);
      const before = windowMean(series, sig.starts, t - opts.compareSec, t);
      const after = windowMean(series, sig.starts, t, t + opts.compareSec);
      const ratio = round((after + eps) / (before + eps), 1);
      const delta = infraOnset === null ? null : infraOnset - t;
      const proximity = delta === null || delta < -sig.bucketSec ? 0 : Math.exp(-Math.max(0, delta) / opts.regressionSec);
      const score = round(proximity * Math.min(1, Math.log2(Math.max(ratio, 1)) / 3), 3);
      return { deployment: ref(d), delta_sec: delta, error_before: round(before, 4), error_after: round(after, 4), ratio, proximity: round(proximity, 3), score };
    })
    .sort((a, b) => b.score - a.score);
}

/** Consecutive ERROR deployments on the same branch since the last READY one (newest first input). */
export function brokenStreak(deploys: VercelDeployment[], branch: string | null): { list: VercelDeployment[]; lastGood: VercelDeployment | null } {
  const same = deploys.filter((d) => (ref(d).branch ?? null) === branch).sort((a, b) => b.created - a.created);
  const list: VercelDeployment[] = [];
  for (const d of same) {
    const s = stateOf(d);
    if (s === "READY") return { list, lastGood: d };
    if (s === "ERROR") list.push(d);
  }
  return { list, lastGood: null };
}

export function impactSince(sig: InfraSignal | undefined, onset: number | null): { errors: number; rate: number | null; minutes: number; ongoing: boolean } {
  if (!sig || onset === null) return { errors: 0, rate: null, minutes: 0, ongoing: false };
  let errors = 0;
  let req = 0;
  sig.starts.forEach((s, i) => {
    if (s < onset) return;
    errors += sig.values[i] ?? 0;
    req += sig.edge?.requests[i] ?? 0;
  });
  return {
    errors: Math.round(errors),
    rate: sig.edge ? round(safeDiv(errors, req), 4) : null,
    minutes: Math.round((sig.flagged.filter(Boolean).length * sig.bucketSec) / 60),
    ongoing: sig.flagged[sig.flagged.length - 1] === true || sig.flagged[sig.flagged.length - 2] === true,
  };
}
