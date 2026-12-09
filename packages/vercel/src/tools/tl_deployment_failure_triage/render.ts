import type { Confidence, DataGap } from "@hugr-datadog/shared/incident";
import { duration, hhmm, mdTable, pct, scoreConfidence } from "@hugr-datadog/shared/incident";
import type { DeploymentFailureTriageParams } from "./schema.js";
import type { TriageResult, Verdict } from "./types.js";

type Partial = Omit<TriageResult, "decision" | "recurrence" | "confidence">;

export function decide(v: { suspect: boolean; infraFlagged: boolean; failing: TriageResult["failing"] }): Verdict {
  if (v.suspect) return "PROD_REGRESSION_FROM_DEPLOY";
  if (v.infraFlagged) return "INFRA_INCIDENT_NOT_DEPLOY";
  if (v.failing) return v.failing.target === "production" ? "BUILD_FAILURE_BLOCKING_RELEASE" : "BUILD_FAILURE_PREVIEW_ONLY";
  return "NO_FAILURE";
}

const t = (isoStr: string | null | undefined): string => (isoStr ? hhmm(Date.parse(isoStr) / 1000) : "?");
const commit = (d: { sha: string | null; message: string | null }): string => (d.sha ? ` (${d.sha}${d.message ? ` "${d.message}"` : ""})` : "");

export function decisionSentence(r: Partial, p: DeploymentFailureTriageParams): string {
  const s = r.join.suspect;
  const rb = r.production.rollback_target;
  const i = r.impact;
  const f = r.failing;
  const errTxt = (): string =>
    `${i.error_requests_since_onset.toLocaleString("en-US")} ${r.onset.source === "cloudflare" ? "edge 5xx" : "app errors"} over ${i.degraded_minutes}m${i.error_rate_since_onset !== null ? ` (${pct(i.error_rate_since_onset, 1)} of requests)` : ""}${i.ongoing ? ", still ongoing" : ", recovered"}`;
  if (r.verdict === "PROD_REGRESSION_FROM_DEPLOY" && s) {
    const rate = r.onset.source === "cloudflare" ? `5xx rate ${pct(s.error_before, 1)} → ${pct(s.error_after, 1)}` : `errors ${s.error_before} → ${s.error_after}/bucket`;
    return `Production deploy ${s.deployment.id}${commit(s.deployment)} at ${t(s.deployment.ready ?? s.deployment.created)} caused a regression: errors started ${duration(s.delta_sec ?? 0)} later (${t(r.onset.infra_at)}), ${rate} (${s.ratio}×), ${errTxt()}; roll back to ${rb ? `${rb.id} (${t(rb.ready ?? rb.created)})` : "the previous READY production deployment"}.`;
  }
  const buildPart = f
    ? `Build ${f.id}${commit(f)} failed with ${f.build.error_class}${f.build.first_error ? ` ("${f.build.first_error.slice(0, 90)}")` : ""}${f.failed_checks.length ? ` and ${f.failed_checks.length} failed check(s)` : ""}; ${r.broken_streak.branch ?? "the branch"} broken for ${r.impact.hours_broken ?? 0}h across ${r.broken_streak.deployments} deployment(s)`
    : "";
  if (r.verdict === "INFRA_INCIDENT_NOT_DEPLOY") {
    const top = r.join.candidates[0];
    return `Errors began at ${t(r.onset.infra_at)} (${errTxt()}) but no production deploy explains them${top ? ` (closest ${top.deployment.id}, score ${top.score})` : ""} — treat as infra/dependency incident, not a rollback${buildPart ? `; separately: ${buildPart}` : ""}.`;
  }
  if (f) {
    const prod = r.join.available ? `production is unaffected (still serving ${r.production.current?.id ?? "previous deployment"}, no edge/app error onset)` : "production impact unknown (no edge/app data)";
    return `${buildPart}; ${prod}; fix: ${f.build.fix}`;
  }
  return `No failing deployments or production error onset for ${p.project_id_or_name} in the last ${p.lookback_hours}h${r.join.available ? "" : " (no edge/app data)"}.`;
}

export function buildConfidence(r: Partial, gaps: DataGap[]): Confidence {
  const s = r.join.suspect;
  const regress = r.verdict === "PROD_REGRESSION_FROM_DEPLOY";
  const second = r.join.candidates[1]?.score ?? 0;
  return scoreConfidence(
    [
      {
        name: "attribution",
        weight: 0.35,
        score: !r.join.available ? 0 : regress && s ? Math.min(1, s.score + (s.score - second)) : 1 - (r.join.candidates[0]?.score ?? 0),
        reason: !r.join.available ? "no infra signal" : `top deploy score ${r.join.candidates[0]?.score ?? 0}, runner-up ${second}`,
      },
      {
        name: "build_diagnosis",
        weight: 0.25,
        score: !r.failing ? 1 : r.failing.build.error_class === "UNKNOWN" ? 0.3 : r.failing.build.first_error_at ? 1 : 0.7,
        reason: r.failing ? `${r.failing.build.error_class} from ${r.failing.build.error_lines} error lines` : "no failing build",
      },
      {
        name: "cross_source_agreement",
        weight: 0.2,
        score: r.join.edge_app_agreement ? Math.max(r.join.edge_app_agreement.strength, 0.5) : r.join.available ? 0.5 : 0,
        reason: r.join.edge_app_agreement ? `edge×app overlap ${pct(r.join.edge_app_agreement.overlap_share)}` : "single infra source",
      },
      { name: "rollback_known", weight: 0.2, score: r.production.rollback_target ? 1 : 0.3, reason: r.production.rollback_target ? `rollback target ${r.production.rollback_target.id}` : "no READY production deployment found" },
    ],
    gaps,
  );
}

export function renderContent(r: TriageResult): string {
  const f = r.failing;
  return [
    `## ${r.verdict} — confidence ${r.confidence.score} (${r.confidence.level})`,
    `**${r.decision}**`,
    "",
    `**Onset:** infra ${r.onset.infra_at ?? "none"} (${r.onset.source ?? "-"}); vs suspect deploy ${r.onset.vs_suspect_deploy_sec ?? "n/a"}s; build broken since ${r.onset.build_broken_since ?? "n/a"}`,
    `**Join:** ${r.join.available ? `${r.join.candidates.length} prod deploys ranked; edge×app ${r.join.edge_app_agreement ? `overlap ${pct(r.join.edge_app_agreement.overlap_share)}, r=${r.join.edge_app_agreement.pearson_r}` : "n/a"}` : "unavailable"}`,
    `**Memory:** ${r.fingerprint.id}${r.recurrence.seen_before ? ` — RECURRENCE #${r.recurrence.occurrences} (last ${r.recurrence.last_seen})` : ""}`,
    r.degraded ? `**Degraded:** ${r.data_gaps.map((g) => `${g.source} (${g.reason})`).join(", ")}` : "",
    f ? `**Failing build:** ${f.id} ${f.branch ?? ""} ${f.sha ?? ""} → ${f.build.error_class}; first error: \`${f.build.first_error ?? "-"}\`; checks failed: ${f.failed_checks.map((c) => c.name).join(", ") || "none"}` : "",
    "",
    "### Production deploys ranked by attribution",
    mdTable(
      ["deployment", "live at", "commit", "Δ onset", "before", "after", "ratio", "score"],
      r.join.candidates.map((c) => [c.deployment.id, c.deployment.ready ?? c.deployment.created, `${c.deployment.sha ?? ""} ${c.deployment.message ?? ""}`.trim(), c.delta_sec ?? "-", c.error_before, c.error_after, c.ratio, c.score]),
    ),
    `**Rollback target:** ${r.production.rollback_target ? `${r.production.rollback_target.id} ${r.production.rollback_target.url}` : "none found"}`,
  ]
    .filter((l) => l !== "")
    .join("\n");
}
