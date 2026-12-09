// pd_deployment_rca — incident protocol layer.
// PagerDuty incident + top change event → real error onset from Cloudflare/Datadog
// → "deploy at T caused incident, onset +X min, paged +Y min" → GitHub link join
// → memory → $ impact incl. projection to the service's MTTR baseline.

import type { ToolContext } from "@hugr/kernel/tool";
import {
  applyPenalty, crossSystemJoin, estimateImpact, formatCount, formatUsd, joinPhrase, minutesBetween,
  rememberAndMatch, resolveFingerprintStore, resolveIncidentSources, shortIso,
  type CorrelateConfig, type FingerprintStore, type IncidentVerdict,
} from "@hugr-datadog/shared/incident/protocol";
import type { CausalVerdict, ChangeEventBase, IncidentMeta, MttrAnalysis } from "./types.js";

export const TOOL = "pd_deployment_rca";
const MIN = 60_000;

export interface GitRef {
  repo: string;
  kind: "commit" | "pull" | "compare" | "release";
  ref: string;
  url: string;
}

/** Parse GitHub commit / PR / compare / release links carried on PagerDuty change events. */
export function parseGitHubLinks(links: Array<{ href?: string }> | undefined, summary = ""): GitRef[] {
  const out: GitRef[] = [];
  const texts = [...(links ?? []).map((l) => l.href ?? ""), summary];
  const re = /https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(commit|pull|compare|releases\/tag)\/([\w.\-/]+?)(?=[\s)"'#?]|$)/g;
  for (const t of texts) {
    for (const m of t.matchAll(re)) {
      const kind = m[2] === "releases/tag" ? "release" : (m[2] as GitRef["kind"]);
      out.push({ repo: m[1]!, kind, ref: kind === "commit" ? m[3]!.slice(0, 40) : m[3]!, url: m[0] });
    }
  }
  return out.filter((g, i) => out.findIndex((x) => x.url === g.url) === i).slice(0, 5);
}

export type RcaCode = "DEPLOY_CAUSED" | "DEPLOY_SUSPECTED" | "NOT_DEPLOY" | "NO_CHANGE_FOUND";

export interface RcaVerdict {
  verdict: IncidentVerdict;
  code: RcaCode;
  meta: IncidentMeta;
  candidate: ChangeEventBase | null;
  git: GitRef[];
  deployToPageMin: number | null;
  onsetAfterDeployMin: number | null;
  pagedAfterOnsetMin: number | null;
  elapsedMin: number;
  mttrBaselineMin: number | null;
  config: CorrelateConfig | undefined;
}

/**
 * Run the protocol for one PagerDuty incident.
 * @param ctx tool context
 * @param args incident meta, existing causal verdict + MTTR, raw change events (for links), config
 */
export async function buildRcaVerdict(
  ctx: ToolContext<unknown>,
  args: { meta: IncidentMeta; causal: CausalVerdict; mttr: MttrAnalysis; rawEvents: Array<{ id: string; links?: Array<{ href?: string }>; summary?: string }>; config: CorrelateConfig | undefined; degraded: string[] },
): Promise<RcaVerdict> {
  const now = ctx.clock?.now() ?? Date.now();
  const { meta } = args;
  const created = Date.parse(meta.created_at);
  const I = Number.isFinite(created) ? created : now;
  const candidate = args.causal.top_candidate;
  const C = candidate ? Date.parse(candidate.timestamp) : NaN;
  const hasC = Number.isFinite(C);
  const end = meta.resolved_at ? Date.parse(meta.resolved_at) : now;
  // Baseline ends 60 min BEFORE the change so an onset that precedes the change is
  // detectable (that contradiction is what flips the verdict to NOT_DEPLOY).
  const anchor = hasC && C < I ? C : I;
  const splitAt = anchor - 60 * MIN;
  const since = Math.max(I - 6 * 60 * MIN, Math.min(I - 3 * 60 * MIN, anchor - 3 * 60 * MIN));
  const until = Math.min(Math.max(end, I + 15 * MIN), I + 3 * 60 * MIN, Math.max(now, I + MIN));

  const raw = candidate ? args.rawEvents.find((e) => e.id === candidate.id) : undefined;
  const git = parseGitHubLinks(raw?.links, raw?.summary ?? candidate?.summary ?? "");

  const sources = resolveIncidentSources(ctx.user as { extras?: Record<string, unknown> } | undefined, ctx.extras);
  const join = await crossSystemJoin({ since, until, splitAt, bucketMs: MIN, config: args.config, sources, primary: null });
  const onsetIso = join.first_mover?.onset_at ?? null;

  const deployToPageMin = hasC ? minutesBetween(C, I) : null;
  const onsetAfterDeployMin = hasC && onsetIso ? minutesBetween(C, onsetIso) : null;
  const pagedAfterOnsetMin = onsetIso ? minutesBetween(onsetIso, I) : null;
  const elapsedMin = Math.max(0, minutesBetween(I, end) ?? 0);
  const mttrBaselineMin = args.mttr.baseline_mttr_seconds !== null ? Math.round(args.mttr.baseline_mttr_seconds / 6) / 10 : null;

  const precedes = deployToPageMin !== null && deployToPageMin >= 0;
  const contradiction = onsetAfterDeployMin !== null && onsetAfterDeployMin < -5; // errors started before the deploy
  const onsetFits = onsetAfterDeployMin !== null && onsetAfterDeployMin >= -5 && onsetAfterDeployMin <= 60;
  const code: RcaCode = !candidate ? "NO_CHANGE_FOUND"
    : contradiction || !precedes ? "NOT_DEPLOY"
    : (onsetFits || (onsetIso === null && deployToPageMin! <= 60)) ? "DEPLOY_CAUSED" : "DEPLOY_SUSPECTED";

  const base = Math.min(0.95, Math.max(0.1, 0.35
    + (precedes && deployToPageMin! <= 60 ? 0.25 : precedes && deployToPageMin! <= 120 ? 0.15 : 0)
    + (onsetFits ? 0.2 : 0)
    + (git.length > 0 ? 0.1 : 0)
    + (args.causal.mode === "CORRELATION" && candidate ? 0.05 : 0)
    + (contradiction ? 0.25 : 0))); // a contradiction is strong evidence for NOT_DEPLOY
  const confidence = applyPenalty(base, join.confidence_penalty + 0.1 * args.degraded.length);

  const failed = join.edge?.incident_5xx ?? join.apm?.incident_errors ?? null;
  const impactStart = onsetIso ?? meta.created_at;
  const impact = estimateImpact({
    affected_requests: failed,
    duration_minutes: Math.max(0, minutesBetween(impactStart, end) ?? 0),
    failing_requests_per_minute: meta.resolved_at ? 0 : join.edge?.failing_requests_per_minute ?? null,
    rates: { usd_per_request: args.config?.usd_per_request, usd_per_user: args.config?.usd_per_user, usd_per_minute: args.config?.usd_per_minute },
    env: ctx.env,
    extra_assumptions: [
      failed === null ? "No Cloudflare/Datadog volume: impact is duration × usd_per_minute only." : "affected_requests = Cloudflare 5xx (else Datadog errors) after the split point.",
      ...(mttrBaselineMin !== null ? [`Service MTTR baseline ${mttrBaselineMin} min over ${args.mttr.total_incident_count ?? "?"} incidents.`] : []),
    ],
  });
  const remainingMin = mttrBaselineMin !== null && !meta.resolved_at ? Math.max(0, mttrBaselineMin - elapsedMin) : 0;
  const projected = impact.usd_per_hour_if_sustained !== null ? impact.usd_estimate + (impact.usd_per_hour_if_sustained * remainingMin) / 60 : null;

  const gitTxt = git[0] ? `; GitHub ${git[0].kind} ${git[0].kind === "commit" ? git[0].ref.slice(0, 7) : git[0].ref} (${git[0].repo})` : "";
  const cand = candidate ? `"${candidate.summary}" at ${shortIso(candidate.timestamp)}` : "no change event";
  const lead = code === "DEPLOY_CAUSED" ? `Deploy ${cand} caused PD incident ${meta.id} (${meta.service_name})`
    : code === "DEPLOY_SUSPECTED" ? `Deploy ${cand} is a SUSPECT for PD incident ${meta.id} (${meta.service_name})`
    : code === "NOT_DEPLOY" ? `PD incident ${meta.id} (${meta.service_name}) was NOT caused by ${cand}`
    : `PD incident ${meta.id} (${meta.service_name}) has no change event in range`;
  const decision = `${lead}: `
    + `${deployToPageMin !== null ? `paged ${deployToPageMin >= 0 ? "+" : ""}${deployToPageMin} min after the change` : "no change timing"}`
    + `${onsetAfterDeployMin !== null ? `, error onset ${onsetAfterDeployMin >= 0 ? "+" : ""}${onsetAfterDeployMin} min after it (first mover ${join.first_mover?.name})` : ""}`
    + `${pagedAfterOnsetMin !== null ? `, alert lag ${pagedAfterOnsetMin} min` : ""}${gitTxt}; ${joinPhrase(join)}; `
    + `${failed !== null ? `${formatCount(failed)} failed requests, ` : ""}~${formatUsd(impact.usd_estimate)} so far`
    + `${projected !== null && remainingMin > 0 ? `, ~${formatUsd(projected)} if it runs to the ${mttrBaselineMin}-min MTTR baseline` : ""} (${impact.severity}); ${code}; confidence ${confidence.toFixed(2)}.`;
  const hypothesis = code === "DEPLOY_CAUSED"
    ? `The change "${candidate!.summary}" broke ${meta.service_name}; reverting it ends the incident without further mitigation.`
    : code === "DEPLOY_SUSPECTED"
      ? `The change is in range but its timing (${deployToPageMin} min before paging${onsetAfterDeployMin !== null ? `, onset +${onsetAfterDeployMin} min` : ""}) is loose — confirm with the diff before reverting.`
      : code === "NOT_DEPLOY"
        ? `Errors began ${onsetAfterDeployMin !== null ? `${Math.abs(onsetAfterDeployMin)} min before` : "independently of"} the change — look at dependencies, traffic or infra instead of rolling back.`
        : "No deploy/change event explains this incident; treat as runtime/infra until proven otherwise.";

  const memory = await rememberAndMatch(
    { tool: TOOL, error_class: meta.title, route: null, locus: join.locus, service: meta.service_name, extra: { verdict: code, change_type: candidate?.type ?? null } },
    `${code}: ${meta.title}`,
    { store: resolveFingerprintStore(ctx.env, ctx.extras?.["fingerprintStore"] as FingerprintStore | undefined), nowIso: new Date(now).toISOString() },
  );

  return {
    code, meta, candidate, git, deployToPageMin, onsetAfterDeployMin, pagedAfterOnsetMin, elapsedMin, mttrBaselineMin, config: args.config,
    verdict: {
      decision, hypothesis, verdict_code: code, confidence, confidence_base: Math.round(base * 100) / 100,
      onset: { started_at: onsetIso, vs_reference_minutes: pagedAfterOnsetMin, reference: "PagerDuty incident creation", first_mover: join.first_mover?.name ?? null },
      join, memory, impact,
      degraded: [...join.outcomes, ...args.degraded.map((d) => ({ signal: `pagerduty_${d.toLowerCase()}`, provider: "pagerduty", status: "failed" as const, penalty: 0.1, reason: "provider error", fallback: `Open the incident in PagerDuty and read ${d} manually.` }))],
    },
  };
}
