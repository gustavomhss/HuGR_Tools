// sentry_issue_triage_and_forensics — incident protocol layer.
// Sentry issue → onset (24h histogram) → RayID join (Cloudflare) + trace join
// (Datadog) + service-level join → memory fingerprint → $ impact → verdict.

import type { ToolContext } from "@hugr/kernel/tool";
import {
  applyPenalty, bucketize, crossSystemJoin, estimateImpact, formatCount, formatUsd, joinPhrase, minutesBetween,
  rememberAndMatch, resolveFingerprintStore, resolveIncidentSources, shortIso, sumSeries,
  type CorrelateConfig, type FingerprintStore, type IncidentVerdict, type Point, type RayHit, type SignalSpecs, type TraceHit,
} from "@hugr-datadog/shared/incident/protocol";
import type { IssueDetailResponse, EventListItem } from "./types.js";

export const TOOL = "sentry_issue_triage_and_forensics";
const HOUR = 3_600_000;

/** The parts of a Sentry event the join needs (all optional — SDKs differ). */
export interface JoinableEvent {
  timestamp?: string;
  tags?: Array<{ key: string; value: string }>;
  contexts?: { trace?: { trace_id?: string } };
  request?: { url?: string; headers?: Array<[string, string]> | null } | null;
  exception?: { values?: Array<{ type?: string; stacktrace?: { frames?: Array<{ inApp?: boolean }> } }> };
}

export interface IssueEvidence {
  org: string;
  issueId: string;
  title: string;
  culprit: string;
  projectSlug: string;
  assigned: boolean;
  firstSeen: string;
  lastSeen: string;
  count: number;
  userCount: number | null;
  firstRelease: string | null;
  lastRelease: string | null;
  series: Point[];
  exceptionType: string | null;
  inAppFrames: number;
  rayIds: string[];
  traceId: string | null;
  route: string | null;
  eventAt: number | null;
}

const RAY_RE = /^([0-9a-f]{16})(?:-([a-z]{3}))?$/i;

/** Pull Cloudflare Ray IDs from event tags and request headers ("8c1a2b3c4d5e6f70-GRU"). */
export function extractRayIds(e: JoinableEvent | null): string[] {
  if (!e) return [];
  const raw: string[] = [];
  for (const t of e.tags ?? []) if (/^(cf[-_]?ray|ray[-_]?id)$/i.test(t.key)) raw.push(t.value);
  for (const h of e.request?.headers ?? []) if (Array.isArray(h) && /^cf-ray$/i.test(String(h[0]))) raw.push(String(h[1]));
  return [...new Set(raw.map((r) => r.trim()).filter((r) => RAY_RE.test(r)))].slice(0, 10);
}

/** Normalize the fetched Sentry objects into join evidence. */
export function extractEvidence(org: string, d: IssueDetailResponse, events: EventListItem[], e: JoinableEvent | null, nowMs: number): IssueEvidence {
  const stats = d.stats?.["24h"] ?? null;
  const series: Point[] = stats && stats.length
    ? stats.map(([ts, c]) => ({ t: ts * 1000, v: Number(c) || 0 }))
    : bucketize(events.map((ev) => ({ t: Date.parse(ev.timestamp) })).filter((x) => x.t >= nowMs - 24 * HOUR), HOUR);
  const ex = e?.exception?.values?.[0];
  const traceId = e?.contexts?.trace?.trace_id;
  const eventAt = Date.parse(e?.timestamp ?? events[0]?.timestamp ?? "");
  return {
    org,
    issueId: d.id,
    title: d.title,
    culprit: d.culprit ?? "unknown",
    projectSlug: d.project?.slug ?? "unknown",
    assigned: d.assignee !== null && d.assignee !== undefined,
    firstSeen: d.firstSeen,
    lastSeen: d.lastSeen,
    count: parseInt(d.count, 10) || 0,
    userCount: typeof d.userCount === "number" ? d.userCount : null,
    firstRelease: d.firstRelease?.version ?? null,
    lastRelease: d.lastRelease?.version ?? null,
    series,
    exceptionType: ex?.type ?? null,
    inAppFrames: (ex?.stacktrace?.frames ?? []).filter((f) => f.inApp === true).length,
    rayIds: extractRayIds(e),
    traceId: traceId && /^[0-9a-f]{16,32}$/i.test(traceId) ? traceId.toLowerCase() : null,
    route: e?.request?.url ?? null,
    eventAt: Number.isFinite(eventAt) ? eventAt : null,
  };
}

export type IssueVerdictCode = "NEW_REGRESSION" | "SPIKING" | "CHRONIC" | "DORMANT";

export interface IssueVerdict extends IssueEvidence {
  verdict: IncidentVerdict;
  code: IssueVerdictCode;
  windowEvents: number;
  minutesSinceLastSeen: number;
  ray: RayHit | null;
  trace: TraceHit | null;
  config: CorrelateConfig | undefined;
}

/**
 * Run the full protocol for one Sentry issue.
 * @param ctx tool context (user BYOK headers, env, clock, extras for injection)
 * @param ev normalized evidence
 * @param config optional correlate block
 * @returns the verdict and everything the skill/next-actions need
 */
export async function buildIssueVerdict(ctx: ToolContext<unknown>, ev: IssueEvidence, config: CorrelateConfig | undefined): Promise<IssueVerdict> {
  const now = ctx.clock?.now() ?? Date.now();
  const since = now - 24 * HOUR;
  const firstSeenMs = Date.parse(ev.firstSeen);
  const isNew = Number.isFinite(firstSeenMs) && firstSeenMs >= since;
  const splitAt = isNew ? Math.floor(firstSeenMs / HOUR) * HOUR : now - 3 * HOUR;
  const sources = resolveIncidentSources(ctx.user as { extras?: Record<string, unknown> } | undefined, ctx.extras);
  const zone = config?.cloudflare_zone_id;
  const around = ev.eventAt ?? now;

  const extra: SignalSpecs = {};
  if (ev.rayIds.length > 0) {
    extra["cloudflare_ray"] = {
      provider: "cloudflare", weight: 0.1,
      fallback: `Paste Ray ID ${ev.rayIds[0]} into Cloudflare → Security → Events to see the edge decision.`,
      run: sources.edge && zone
        ? () => sources.edge!.rayLookup({ zoneTag: zone, rayNames: ev.rayIds.map((r) => r.slice(0, 16).toLowerCase()), since: around - 15 * 60_000, until: around + 15 * 60_000 })
        : null,
    };
  }
  if (ev.traceId) {
    extra["datadog_trace"] = {
      provider: "datadog", weight: 0.1,
      fallback: `Search Datadog APM → Traces for trace_id:${ev.traceId}.`,
      run: sources.apm ? () => sources.apm!.findTraces({ query: `trace_id:${ev.traceId}`, since: around - 15 * 60_000, until: around + 15 * 60_000, limit: 10 }) : null,
    };
  }

  const join = await crossSystemJoin({
    since, until: now, splitAt, bucketMs: HOUR, config, sources, extra,
    primary: { name: "sentry_events", provider: "sentry", points: ev.series },
  });
  const ray = ((join.extra["cloudflare_ray"] as RayHit[] | undefined) ?? [])[0] ?? null;
  const trace = ((join.extra["datadog_trace"] as TraceHit[] | undefined) ?? [])[0] ?? null;

  const sentryOnset = join.onsets.find((o) => o.name === "sentry_events")?.onset;
  const minutesSinceLastSeen = Math.max(0, minutesBetween(ev.lastSeen, now) ?? 0);
  const code: IssueVerdictCode = minutesSinceLastSeen > 60 ? "DORMANT"
    : sentryOnset?.detected && isNew ? "NEW_REGRESSION"
    : sentryOnset?.detected ? "SPIKING" : "CHRONIC";

  const windowEvents = Math.round(sumSeries(ev.series.filter((p) => p.t >= splitAt))) || (isNew ? ev.count : 0);
  const lastHour = sumSeries(ev.series.filter((p) => p.t >= now - HOUR));
  const startedAt = join.first_mover?.onset_at ?? (isNew ? new Date(firstSeenMs).toISOString() : sentryOnset?.onset_at ?? null);
  const impact = estimateImpact({
    affected_requests: windowEvents,
    affected_users: ev.userCount,
    duration_minutes: startedAt ? Math.max(0, minutesBetween(startedAt, ev.lastSeen) ?? 0) : null,
    failing_requests_per_minute: code === "DORMANT" ? 0 : Math.round((lastHour / 60) * 10) / 10,
    rates: { usd_per_request: config?.usd_per_request, usd_per_user: config?.usd_per_user, usd_per_minute: config?.usd_per_minute },
    env: ctx.env,
    extra_assumptions: ["affected_requests = Sentry events in the incident window (one event ≈ one failed request; sampling makes this a floor)."],
  });

  const base = Math.min(0.95, 0.45
    + (sentryOnset?.detected ? 0.2 : 0)
    + (ev.inAppFrames > 0 ? 0.1 : 0)
    + (ray ? 0.1 : 0)
    + (trace ? 0.1 : 0)
    + (join.lead_lag.length > 0 ? 0.05 : 0));
  const confidence = applyPenalty(base, join.confidence_penalty);

  const rayTxt = ray ? `RayID ${ray.rayName} (${ray.colo ?? "?"}, edge ${ray.edgeStatus ?? "?"}/origin ${ray.originStatus ?? "?"})`
    : ev.rayIds.length ? `RayID ${ev.rayIds[0]} (not found in Cloudflare analytics)` : "no RayID on the event";
  const decision = `Sentry issue ${ev.issueId} "${ev.title}" is ${code}${startedAt ? ` since ${shortIso(startedAt)}` : ""}: `
    + `${formatCount(windowEvents)} events / ${ev.userCount ?? "?"} users in the incident window`
    + `${ev.firstRelease ? `, first seen in release ${ev.firstRelease}` : ""}; correlates to ${rayTxt}`
    + `${trace ? `, Datadog trace ${trace.trace_id} (${trace.service ?? "?"} ${trace.resource ?? ""})` : ""}; ${joinPhrase(join)}; `
    + `locus ${join.locus.toUpperCase()}; ~${formatUsd(impact.usd_estimate)} impact so far`
    + `${impact.usd_per_hour_if_sustained ? `, ~${formatUsd(impact.usd_per_hour_if_sustained)}/h if sustained` : ""} (${impact.severity}); confidence ${confidence.toFixed(2)}.`;
  const hypothesis = code === "NEW_REGRESSION" && ev.firstRelease
    ? `Release ${ev.firstRelease} introduced ${ev.exceptionType ?? "this error"} in ${ev.culprit}; reverting it stops new events within one deploy cycle.`
    : code === "SPIKING"
      ? `A runtime condition (traffic, dependency, data) — not a new release — pushed ${ev.culprit} past its baseline; the ${join.locus} layer is where it breaks.`
      : code === "DORMANT"
        ? `The trigger stopped ${Math.round(minutesSinceLastSeen)} min ago; the issue is resolvable unless it recurs.`
        : `Chronic background error in ${ev.culprit}: steady rate, no onset — fix in normal priority, not an incident driver.`;

  const memory = await rememberAndMatch(
    { tool: TOOL, error_class: ev.exceptionType ?? ev.title, route: ev.route ?? ev.culprit, locus: join.locus, service: ev.projectSlug },
    `${code}: ${ev.title}`,
    { store: resolveFingerprintStore(ctx.env, ctx.extras?.["fingerprintStore"] as FingerprintStore | undefined), nowIso: new Date(now).toISOString() },
  );

  return {
    ...ev, code, windowEvents, minutesSinceLastSeen, ray, trace, config,
    verdict: {
      decision, hypothesis, verdict_code: code, confidence, confidence_base: Math.round(base * 100) / 100,
      onset: { started_at: startedAt, vs_reference_minutes: startedAt ? minutesBetween(startedAt, ev.lastSeen) : null, reference: "last seen", first_mover: join.first_mover?.name ?? null },
      join, memory, impact, degraded: join.outcomes,
    },
  };
}
