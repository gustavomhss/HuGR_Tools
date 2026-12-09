// sentry_deploy_regression_report — incident protocol layer.
// Deploy instant → new issues first seen after it (onset +X min) → Cloudflare/Datadog
// error rates before vs after → memory → $ impact → "release added N issues, $X".

import type { ToolContext } from "@hugr/kernel/tool";
import {
  applyPenalty, bucketize, crossSystemJoin, estimateImpact, formatCount, formatUsd, joinPhrase, minutesBetween,
  rememberAndMatch, resolveFingerprintStore, resolveIncidentSources, shortIso,
  type CorrelateConfig, type FingerprintStore, type IncidentVerdict,
} from "@hugr-datadog/shared/incident/protocol";
import type { DeploySummary, IssueRecord, ReleaseResponse, RegressionIssue } from "./types.js";

export const TOOL = "sentry_deploy_regression_report";
const MIN = 60_000;
const BUCKET = 5 * MIN;

export type DeployVerdictCode = "REGRESSION_CONFIRMED" | "REGRESSION_SUSPECTED" | "CLEAN" | "CLEAN_CODE_INFRA_DEGRADED";

export interface DeployVerdict {
  verdict: IncidentVerdict;
  code: DeployVerdictCode;
  org: string;
  version: string;
  commitSha: string;
  commitAuthor: string;
  projectSlug: string;
  deployAt: string | null;
  newIssues: number;
  newEvents: number;
  newUsers: number;
  firstIssueOnsetMin: number | null;
  top: RegressionIssue | null;
  config: CorrelateConfig | undefined;
}

/**
 * Run the protocol for one release.
 * @param ctx tool context
 * @param args fetched Sentry objects (all release-scoped new issues, not only the deploy-window subset)
 * @returns verdict + inputs for skill/next actions
 */
export async function buildDeployVerdict(
  ctx: ToolContext<unknown>,
  args: { org: string; release: ReleaseResponse; summary: DeploySummary; issues: IssueRecord[]; top: RegressionIssue | null; config: CorrelateConfig | undefined; degraded: string[] },
): Promise<DeployVerdict> {
  const now = ctx.clock?.now() ?? Date.now();
  const deployIso = args.summary.deployDateFinished ?? args.release.dateReleased ?? args.release.dateCreated ?? null;
  const deployMs = deployIso ? Date.parse(deployIso) : NaN;
  const T = Number.isFinite(deployMs) ? deployMs : now - 60 * MIN;
  const since = T - 2 * 60 * MIN;
  const until = Math.min(now, T + 4 * 60 * MIN);

  const issues = args.issues;
  const newEvents = issues.reduce((a, i) => a + (parseInt(i.count, 10) || 0), 0);
  const newUsers = issues.reduce((a, i) => a + (typeof i.userCount === "number" ? i.userCount : 0), 0);
  const firstSeens = issues.map((i) => Date.parse(i.firstSeen)).filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  const firstIssueOnsetMin = firstSeens.length ? minutesBetween(T, firstSeens[0]!) : null;

  const sources = resolveIncidentSources(ctx.user as { extras?: Record<string, unknown> } | undefined, ctx.extras);
  const join = await crossSystemJoin({
    since, until: Math.max(until, T + BUCKET), splitAt: T, bucketMs: BUCKET, config: args.config, sources,
    primary: { name: "sentry_new_issues", provider: "sentry", points: bucketize(firstSeens.map((t) => ({ t })), BUCKET) },
  });

  const jumped = (join.edge !== null && join.edge.incident_5xx_rate >= 0.01 && join.edge.incident_5xx_rate >= 2 * join.edge.baseline_5xx_rate)
    || (join.apm !== null && join.apm.incident_error_rate >= 0.005 && join.apm.incident_error_rate >= 2 * join.apm.baseline_error_rate);
  const quickOnset = firstIssueOnsetMin !== null && firstIssueOnsetMin >= -5 && firstIssueOnsetMin <= 60;
  const n = issues.length;
  const code: DeployVerdictCode = n === 0
    ? (jumped ? "CLEAN_CODE_INFRA_DEGRADED" : "CLEAN")
    : (jumped || n >= 3 || newEvents >= 100 || args.top?.priority === "critical") ? "REGRESSION_CONFIRMED" : "REGRESSION_SUSPECTED";

  const base = Math.min(0.95, 0.4
    + (Number.isFinite(deployMs) && args.summary.deployDateFinished ? 0.2 : Number.isFinite(deployMs) ? 0.1 : 0)
    + (quickOnset ? 0.15 : 0)
    + (jumped ? 0.15 : n === 0 && (join.edge || join.apm) ? 0.15 : 0)
    + (args.top?.errorType ? 0.05 : 0)
    + (args.degraded.length === 0 ? 0.05 : 0));
  const confidence = applyPenalty(base, join.confidence_penalty + 0.1 * args.degraded.length);

  const minutesSinceDeploy = Math.max(1, minutesBetween(T, now) ?? 1);
  const impact = estimateImpact({
    affected_requests: newEvents,
    affected_users: newUsers || null,
    duration_minutes: firstSeens.length ? Math.max(0, minutesBetween(firstSeens[0]!, now) ?? 0) : null,
    failing_requests_per_minute: join.edge && jumped ? join.edge.failing_requests_per_minute : Math.round((newEvents / minutesSinceDeploy) * 10) / 10,
    rates: { usd_per_request: args.config?.usd_per_request, usd_per_user: args.config?.usd_per_user, usd_per_minute: args.config?.usd_per_minute },
    env: ctx.env,
    extra_assumptions: [
      "affected_requests = events of issues whose firstRelease is this version (sampled ⇒ floor).",
      "affected_users = sum of per-issue userCount (users can overlap across issues ⇒ upper bound).",
    ],
  });

  const onsetTxt = firstIssueOnsetMin === null ? "no new issue yet" : `first new issue ${firstIssueOnsetMin >= 0 ? "+" : ""}${firstIssueOnsetMin} min after deploy`;
  const decision = code.startsWith("CLEAN")
    ? `Release ${args.release.version} (commit ${args.summary.commitSha || "?"}${args.summary.commitAuthor ? ` by ${args.summary.commitAuthor}` : ""}) added 0 new issues since deploy ${shortIso(deployIso)}; ${joinPhrase(join)}${code === "CLEAN_CODE_INFRA_DEGRADED" ? " — error rates rose anyway, so look at infra/dependencies, not this code" : ""}; confidence ${confidence.toFixed(2)}.`
    : `Release ${args.release.version} (commit ${args.summary.commitSha || "?"}${args.summary.commitAuthor ? ` by ${args.summary.commitAuthor}` : ""}) added ${n} new issue${n === 1 ? "" : "s"} (${formatCount(newEvents)} events, ${newUsers || "?"} users), ${onsetTxt} (deploy ${shortIso(deployIso)}); `
      + `${joinPhrase(join)}; top: "${args.top?.title ?? issues[0]?.title ?? "?"}"; ~${formatUsd(impact.usd_estimate)} estimated impact`
      + `${impact.usd_per_hour_if_sustained ? `, ~${formatUsd(impact.usd_per_hour_if_sustained)}/h if not rolled back` : ""} (${impact.severity}); ${code}; confidence ${confidence.toFixed(2)}.`;
  const hypothesis = code === "REGRESSION_CONFIRMED"
    ? `Commit ${args.summary.commitSha || "?"} in ${args.release.version} introduced ${args.top?.errorType ?? "the top new error"} at ${args.top?.culprit ?? issues[0]?.culprit ?? "?"}; rolling back returns new-issue rate to 0 and error rates to baseline.`
    : code === "REGRESSION_SUSPECTED"
      ? `${args.release.version} introduced low-volume new errors; not yet incident-grade — watch the next 30 min before rolling back.`
      : code === "CLEAN_CODE_INFRA_DEGRADED"
        ? "The error-rate jump after the deploy is not explained by new code-level issues — dependency, config or infra change in the same window."
        : `${args.release.version} is clean: no new issue classes and no cross-system error jump.`;

  const memory = await rememberAndMatch(
    { tool: TOOL, error_class: args.top?.errorType ?? args.top?.title ?? issues[0]?.title ?? code, route: args.top?.culprit ?? issues[0]?.culprit ?? null, locus: join.locus, service: args.summary.deployEnvironment ?? null, extra: { verdict: code } },
    `${code}: ${args.release.version} +${n} issues`,
    { store: resolveFingerprintStore(ctx.env, ctx.extras?.["fingerprintStore"] as FingerprintStore | undefined), nowIso: new Date(now).toISOString() },
  );

  return {
    code, org: args.org, version: args.release.version, commitSha: args.summary.commitSha, commitAuthor: args.summary.commitAuthor,
    projectSlug: args.release.projects?.[0]?.slug ?? issues[0]?.project?.slug ?? "unknown",
    deployAt: deployIso, newIssues: n, newEvents, newUsers, firstIssueOnsetMin, top: args.top ?? null, config: args.config,
    verdict: {
      decision, hypothesis, verdict_code: code, confidence, confidence_base: Math.round(base * 100) / 100,
      onset: { started_at: firstSeens.length ? new Date(firstSeens[0]!).toISOString() : null, vs_reference_minutes: firstIssueOnsetMin === null ? null : -firstIssueOnsetMin, reference: "deploy", first_mover: join.first_mover?.name ?? null },
      join, memory, impact,
      degraded: [...join.outcomes, ...args.degraded.map((d) => ({ signal: `sentry_${d.toLowerCase()}`, provider: "sentry", status: "failed" as const, penalty: 0.1, reason: "provider error", fallback: `Open the release page in Sentry and read ${d} manually.` }))],
    },
  };
}
