// vercel_deployment_failure_triage — failing build triage + deploy ↔ error onset attribution.
import type { InfraSignal } from "@hugr-datadog/shared/incident";
import type { VercelCheck, VercelDeployment, VercelEvent } from "../../incident/types.js";
import { appSource, edgeSource } from "@hugr-datadog/shared/incident";
import type { SourceSpec, IncidentResult } from "@hugr-datadog/shared/incident";
import { buildFingerprint, hourBand, iso, joinSeries, joinStrength, recallAndRemember, round, runSources, ToolExecutionError, withSkill } from "@hugr-datadog/shared/incident";
import type { VercelToolContext } from "../../incident/context.js";
import { attributeDeploys, brokenStreak, idOf, impactSince, liveAt, ref, stateOf } from "./analyze.js";
import { diagnoseBuild, normalizeError } from "./classify.js";
import { meta } from "./meta.js";
import { buildConfidence, decide, decisionSentence, renderContent } from "./render.js";
import type { DeploymentFailureTriageParams } from "./schema.js";
import { buildSkill } from "./skill.js";
import type { TriageResult } from "./types.js";

export async function runDeploymentFailureTriage(p: DeploymentFailureTriageParams, ctx: VercelToolContext): Promise<IncidentResult> {
  const base = ctx.clients.vercel;
  if (!base) throw new ToolExecutionError("missing_credentials", "Vercel client not configured.", "Set VERCEL_TOKEN (read access to deployments).");
  const vercel = base.withTeam(p.team_id);
  const end = p.window_end ?? Math.floor(ctx.now() / 1000);
  const w = { start: end - Math.round(p.lookback_hours * 3600), end };
  const bucketSec = p.bucket_minutes * 60;

  // Phase 1 (parallel): deployments (required) + prod READY history + edge + app.
  const s1 = await runSources({
    recent: { required: true, impact: "no deployments", run: () => vercel.listDeployments({ projectId: p.project_id_or_name, since: w.start * 1000, until: w.end * 1000, limit: 100 }) } satisfies SourceSpec<VercelDeployment[]>,
    production: { required: false, impact: "no rollback target older than the window", run: () => vercel.listDeployments({ projectId: p.project_id_or_name, target: "production", state: "READY", limit: 10 }) } satisfies SourceSpec<VercelDeployment[]>,
    cloudflare: edgeSource(ctx.clients.cloudflare, { zoneTag: p.cf_zone_tag, paths: p.cf_paths, hosts: p.cf_hosts, minErrRate: p.edge_min_error_rate, minErrors: p.edge_min_errors }, w, bucketSec, "no edge 5xx onset: cannot tell if production is hurting or attribute it to a deploy") satisfies SourceSpec<InfraSignal>,
    datadog: appSource(ctx.clients.datadog, { metricQuery: p.dd_metric_query, logQuery: p.dd_log_query }, w, bucketSec, "no app-error onset; edge-only view") satisfies SourceSpec<InfraSignal>,
  });
  if (s1.fatal) throw new ToolExecutionError("required_source_failed", `Vercel deployments unavailable: ${s1.fatal.detail}`, "Check VERCEL_TOKEN scope and team_id.");
  const recent = s1.values.recent ?? [];
  const prodReady = [...(s1.values.production ?? []), ...recent.filter((d) => d.target === "production" && stateOf(d) === "READY")]
    .filter((d, i, a) => a.findIndex((x) => idOf(x) === idOf(d)) === i)
    .sort((a, b) => b.created - a.created);

  // Phase 2 (parallel): focus failing deployment detail, build events, checks.
  const failingList = recent.filter((d) => stateOf(d) === "ERROR").sort((a, b) => b.created - a.created);
  const focusId = p.deployment_id ?? (failingList[0] ? idOf(failingList[0]) : undefined);
  const s2 = await runSources({
    detail: { required: false, impact: "error message from deployment detail missing", run: focusId ? () => vercel.getDeployment(focusId) : null } satisfies SourceSpec<VercelDeployment>,
    events: { required: false, impact: "build log unavailable: error class from errorMessage only", run: focusId ? () => vercel.getBuildEvents(focusId) : null } satisfies SourceSpec<VercelEvent[]>,
    checks: { required: false, impact: "CI checks unknown", run: focusId ? () => vercel.getChecks(focusId) : null } satisfies SourceSpec<VercelCheck[]>,
  });
  const gaps = [...s1.gaps, ...(focusId ? s2.gaps : [])];
  const focus = s2.values.detail ?? failingList.find((d) => idOf(d) === focusId) ?? null;
  const build = focus ? diagnoseBuild(s2.values.events ?? [], focus.errorMessage ?? focus.aliasError?.message ?? null) : null;
  const streak = focus ? brokenStreak(recent, ref(focus).branch) : { list: [], lastGood: null };

  // Onset + attribution: errors vs production deploys in the window.
  const edge = s1.values.cloudflare;
  const app = s1.values.datadog;
  const primary = edge ?? app;
  const infraOnset = primary?.onsetTs ?? null;
  const prodInWindow = prodReady.filter((d) => liveAt(d) >= w.start && liveAt(d) < w.end);
  const candidates = primary ? attributeDeploys(prodInWindow, primary, infraOnset, { compareSec: p.compare_minutes * 60, regressionSec: p.regression_window_minutes * 60 }) : [];
  const top = candidates[0];
  const suspect = top && top.score >= 0.3 && top.delta_sec !== null && top.delta_sec <= p.regression_window_minutes * 60 ? top : null;
  const agreement = edge && app ? joinSeries(app.values, edge.values, edge.flagged, edge.starts, bucketSec, 1) : null;
  const suspectTime = suspect ? Date.parse(suspect.deployment.ready ?? suspect.deployment.created) / 1000 : null;
  const rollback = suspectTime !== null ? (prodReady.find((d) => liveAt(d) < suspectTime) ?? null) : (prodReady[0] ?? null);
  const imp = impactSince(primary, infraOnset);
  const failingRef = focus ? { ...ref(focus), build: build ?? diagnoseBuild([], null), failed_checks: (s2.values.checks ?? []).filter((c) => c.conclusion === "failed" || c.conclusion === "canceled").map((c) => ({ name: c.name, conclusion: c.conclusion ?? null, blocking: c.blocking })) } : null;
  const verdict = decide({ suspect: suspect !== null, infraFlagged: infraOnset !== null, failing: failingRef });
  const brokenSince = streak.list.length ? (streak.list[streak.list.length - 1]?.created ?? null) : null;

  const fingerprint = buildFingerprint("vercel", {
    verdict,
    project: p.project_id_or_name,
    error_class: build?.error_class ?? "none",
    error_sig: normalizeError(build?.first_error ?? null),
    onset_band: hourBand(infraOnset),
    edge_only: agreement ? agreement.overlap_share < 0.3 : null,
  });
  const partial: Omit<TriageResult, "decision" | "recurrence" | "confidence"> = {
    tool: "vercel_deployment_failure_triage",
    verdict,
    project: p.project_id_or_name,
    window: { start: iso(w.start) ?? "", end: iso(w.end) ?? "", bucket_minutes: p.bucket_minutes },
    failing: failingRef,
    broken_streak: { deployments: streak.list.length, since: brokenSince ? (iso(Math.floor(brokenSince / 1000)) ?? null) : null, branch: focus ? ref(focus).branch : null, commits: new Set(streak.list.map((d) => ref(d).sha)).size },
    production: { current: prodReady[0] ? ref(prodReady[0]) : null, rollback_target: rollback ? ref(rollback) : null },
    onset: { infra_at: iso(infraOnset), source: primary?.source ?? null, vs_suspect_deploy_sec: suspect?.delta_sec ?? null, build_broken_since: brokenSince ? (iso(Math.floor(brokenSince / 1000)) ?? null) : null },
    join: { available: primary !== undefined, sources: [edge, app].filter((x): x is InfraSignal => x !== undefined).map((x) => x.source), candidates: candidates.slice(0, 5), suspect, edge_app_agreement: agreement ? { ...agreement, strength: joinStrength(agreement) } : null },
    impact: {
      error_requests_since_onset: imp.errors,
      error_rate_since_onset: imp.rate,
      degraded_minutes: imp.minutes,
      ongoing: imp.ongoing,
      blocked_commits: new Set(streak.list.map((d) => ref(d).sha)).size,
      hours_broken: brokenSince ? round((end - brokenSince / 1000) / 3600, 1) : null,
    },
    fingerprint,
    degraded: gaps.some((g) => !g.required),
    data_gaps: gaps,
  };
  const decision = decisionSentence(partial, p);
  const recurrence = await recallAndRemember(ctx.memory, meta.name, fingerprint.id, decision, ctx.now());
  const confidence = buildConfidence(partial, gaps);
  const result: TriageResult = { ...partial, decision, recurrence, confidence };
  return withSkill({ content: renderContent(result), structured: result }, buildSkill(result, p));
}
