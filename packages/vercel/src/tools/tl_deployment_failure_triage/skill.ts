import type { NextAction, SkillBlock } from "@hugr-datadog/shared/incident";
import type { DeploymentFailureTriageParams } from "./schema.js";
import type { TriageResult } from "./types.js";

export function buildSkill(r: TriageResult, p: DeploymentFailureTriageParams): SkillBlock {
  const rb = r.production.rollback_target;
  const s = r.join.suspect;
  const f = r.failing;
  const agree = r.join.edge_app_agreement;
  const actions: NextAction[] = [
    {
      when: `verdict == PROD_REGRESSION_FROM_DEPLOY AND impact.ongoing (now ${r.verdict}, ongoing=${r.impact.ongoing})`,
      triggered: r.verdict === "PROD_REGRESSION_FROM_DEPLOY" && r.impact.ongoing,
      priority: "P0",
      action: `Roll back now: \`vercel rollback ${rb?.url ?? "<previous-deployment-url>"}\`${p.team_id ? ` --scope ${p.team_id}` : ""} (Instant Rollback), then re-run this tool to confirm the 5xx rate returns to ${s ? `${(s.error_before * 100).toFixed(2)}%` : "baseline"}. Revert commit ${s?.deployment.sha ?? "?"} before re-deploying.`,
      params: { rollback_to: rb?.id, rollback_url: rb?.url, suspect: s?.deployment.id },
    },
    {
      when: "verdict == PROD_REGRESSION_FROM_DEPLOY AND NOT ongoing",
      triggered: r.verdict === "PROD_REGRESSION_FROM_DEPLOY" && !r.impact.ongoing,
      priority: "P1",
      action: "Errors recovered on their own (cold start / migration / cache warm-up?). Keep the deploy but open a postmortem with this onset and the before/after ratio.",
    },
    {
      when: "verdict == INFRA_INCIDENT_NOT_DEPLOY",
      triggered: r.verdict === "INFRA_INCIDENT_NOT_DEPLOY",
      priority: "P0",
      action: `Do NOT roll back. ${agree && agree.overlap_share < 0.3 ? "Edge 5xx without app errors → origin unreachable / platform / network: check Vercel + Cloudflare status and origin connectivity." : "App errors match edge errors → dependency (DB, third-party API) or config change; check Datadog for the failing dependency."}`,
    },
    {
      when: "failing build exists",
      triggered: f !== null,
      priority: r.verdict === "BUILD_FAILURE_BLOCKING_RELEASE" ? "P1" : "P2",
      action: f ? `${f.build.error_class}: ${f.build.fix} First error: "${(f.build.first_error ?? "").slice(0, 160)}". Last good on ${r.broken_streak.branch ?? "branch"}: diff from it to ${f.sha ?? "HEAD"}.` : "-",
      params: f ? { deployment: f.id, error_class: f.build.error_class } : {},
    },
    {
      when: "failed CI checks on the failing deployment",
      triggered: (f?.failed_checks.length ?? 0) > 0,
      priority: "P2",
      action: `Fix failing checks: ${f?.failed_checks.map((c) => `${c.name}${c.blocking ? " (blocking)" : ""}`).join(", ") ?? ""}.`,
    },
    {
      when: `broken_streak.deployments >= 3 (now ${r.broken_streak.deployments})`,
      triggered: r.broken_streak.deployments >= 3,
      priority: "P1",
      action: "Branch broken across several deploys: freeze merges until a green build, or revert to the last good commit.",
    },
    {
      when: "recurrence.seen_before",
      triggered: r.recurrence.seen_before,
      priority: "P2",
      action: `Same failure signature seen ${r.recurrence.occurrences - 1} time(s) before: add a guard (CI check / env validation / memory limit) so it cannot reach a deploy again.`,
    },
    {
      when: "degraded (no Cloudflare/Datadog)",
      triggered: !r.join.available,
      priority: "P2",
      action: "Provide cf_zone_tag (+cf_hosts) and/or dd_metric_query to see whether production is affected and to attribute errors to a deploy.",
    },
  ];
  return {
    intent: "Triage a failing Vercel deployment and, using Cloudflare/Datadog error onset, decide whether a production deploy caused a regression (roll back) or the build is just broken (fix forward).",
    how_to_read: [
      "decision: the deploy that caused it (commit, time), error onset and before→after ratio, impact, rollback target — or the build error class and fix.",
      "join.candidates ranks production deploys: score = proximity(onset − deploy) × min(1, log2(after/before)/3).",
      "delta_sec > 0 means errors started after the deploy; a negative delta rules the deploy out.",
      "join.edge_app_agreement: high overlap = app regression; low = edge/origin/network.",
      "failing.build.error_class comes from the earliest matching error line in the build log.",
    ],
    next_actions: actions,
    caveats: [
      "Attribution is temporal + magnitude, not causal proof; config/env changes and feature flags flipped without a deploy are invisible.",
      "Edge flags use a robust in-window baseline; a window that is mostly outage under-flags — shorten lookback_hours.",
      "Rollback target = newest READY production deployment before the suspect; verify it is not also affected.",
      "Build-log classes are regex heuristics (first matching line wins).",
    ],
  };
}
