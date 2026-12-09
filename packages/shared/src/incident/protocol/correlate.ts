// Cross-system join engine: provider signal + Cloudflare edge + Datadog APM on
// one time grid → onsets, who-moved-first, lag correlation, failure locus.

import { z } from "zod";
import { detectOnset, earliestOnset, emptyOnset, minutesBetween, type OnsetResult, type Point } from "./onset.js";
import { densify, pearson, sumSeries } from "./join.js";
import { runSignals, type SignalOutcome, type SignalSpecs } from "./degraded.js";
import type { ApmSeries, EdgeSeries, IncidentSources } from "./sources.js";

/** Optional `correlate` input block shared by every incident tool. */
export const CorrelateInput = z.object({
  cloudflare_zone_id: z.string().regex(/^[0-9a-f]{32}$/i, "32-hex Cloudflare zone tag").optional()
    .describe("Cloudflare zone tag (32 hex) — enables the edge join (needs the CF-API-TOKEN request header)."),
  cloudflare_host: z.string().max(253).optional()
    .describe("Hostname to scope Cloudflare analytics to (e.g. api.example.com)."),
  datadog_service: z.string().max(200).optional()
    .describe("Datadog APM service name — enables the APM join (needs DD-API-KEY + DD-APPLICATION-KEY headers)."),
  datadog_env: z.string().max(100).optional().describe("Datadog env tag (e.g. prod)."),
  datadog_error_query: z.string().max(1000).optional()
    .describe("Override the Datadog error-count metric query (default sum:trace.http.request.errors{service,env}.as_count())."),
  datadog_hits_query: z.string().max(1000).optional()
    .describe("Override the Datadog request-count metric query (default sum:trace.http.request.hits{service,env}.as_count())."),
  usd_per_request: z.number().min(0).max(10_000).optional().describe("Dollar value of one failed request (default env HUGR_USD_PER_REQUEST, else 0.001)."),
  usd_per_user: z.number().min(0).max(1_000_000).optional().describe("Dollar value of one affected user (default env HUGR_USD_PER_USER, else 0.25)."),
  usd_per_minute: z.number().min(0).max(10_000_000).optional().describe("Fixed dollar cost per minute of incident (SLA credits, idle staff; default 0)."),
}).strict();

export type CorrelateConfig = z.infer<typeof CorrelateInput>;

export interface PrimarySignal {
  /** e.g. "sentry_events" */
  name: string;
  provider: string;
  points: Point[];
  direction?: "up" | "down";
}

export interface JoinRequest {
  since: number;
  until: number;
  /** Baseline/incident boundary. */
  splitAt: number;
  bucketMs: number;
  primary: PrimarySignal | null;
  config: CorrelateConfig | undefined;
  sources: IncidentSources;
  /** Tool-specific extra fetches (ray lookup, trace search, ...) run in the same parallel batch. */
  extra?: SignalSpecs;
  /** Weights for the two standard joins. Defaults: edge 0.15, apm 0.15. */
  weights?: { edge?: number; apm?: number };
}

export type Locus = "edge" | "origin" | "app" | "provider" | "unknown";

export interface EdgeStats {
  incident_requests: number;
  incident_5xx: number;
  incident_5xx_rate: number;
  baseline_5xx_rate: number;
  /** Share of incident 5xx produced at the edge without an origin 5xx. */
  edge_only_share: number;
  top_colo: string | null;
  top_country: string | null;
  top_path: string | null;
  failing_requests_per_minute: number;
}

export interface ApmStats {
  incident_errors: number;
  incident_hits: number;
  incident_error_rate: number;
  baseline_error_rate: number;
  query: string;
}

export interface JoinReport {
  onsets: Array<{ name: string; provider: string; onset: OnsetResult }>;
  first_mover: { name: string; provider: string; onset_at: string } | null;
  lead_lag: Array<{ leader: string; follower: string; lag_minutes: number; r: number }>;
  edge: EdgeStats | null;
  apm: ApmStats | null;
  locus: Locus;
  locus_evidence: string[];
  outcomes: SignalOutcome[];
  confidence_penalty: number;
  extra: Record<string, unknown>;
}

/**
 * Run the standard edge + APM joins (plus any tool-specific extra signals) in parallel and correlate them with the primary provider signal.
 * @param req window, primary series, config, sources and extra signal specs
 * @returns onsets, first mover, lead/lag, edge/APM stats, failure locus and degraded outcomes
 */
export async function crossSystemJoin(req: JoinRequest): Promise<JoinReport> {
  const cfg = req.config ?? {};
  const { edge, apm } = req.sources;
  // Cloudflare minute data: clamp to the last 6h of the window to stay inside dataset limits.
  const cfSince = Math.max(req.since, req.until - 6 * 3_600_000);
  const zone = cfg.cloudflare_zone_id;
  const service = cfg.datadog_service;
  const run = await runSignals({
    cloudflare_edge: {
      provider: "cloudflare",
      weight: req.weights?.edge ?? 0.15,
      fallback: "Open Cloudflare → Analytics → Traffic for the zone and compare 5xx by edge vs origin status manually.",
      run: edge && zone ? () => edge.statusSeries({ zoneTag: zone, host: cfg.cloudflare_host, since: cfSince, until: req.until }) : null,
    },
    datadog_apm: {
      provider: "datadog",
      weight: req.weights?.apm ?? 0.15,
      fallback: "Open Datadog APM → Service page for the service and read errors/hits for the same window.",
      run: apm && service
        ? () => apm.errorSeries({ service, env: cfg.datadog_env, since: req.since, until: req.until, errorQuery: cfg.datadog_error_query, hitsQuery: cfg.datadog_hits_query })
        : null,
    },
    ...(req.extra ?? {}),
  });
  const edgeSeries = run.values["cloudflare_edge"] as EdgeSeries | undefined;
  const apmSeries = run.values["datadog_apm"] as ApmSeries | undefined;

  const named: Array<{ name: string; provider: string; points: Point[]; direction: "up" | "down" }> = [];
  if (req.primary) named.push({ name: req.primary.name, provider: req.primary.provider, points: req.primary.points, direction: req.primary.direction ?? "up" });
  if (edgeSeries) {
    named.push({ name: "cf_edge_5xx", provider: "cloudflare", points: edgeSeries.edge5xx, direction: "up" });
    named.push({ name: "cf_origin_5xx", provider: "cloudflare", points: edgeSeries.origin5xx, direction: "up" });
  }
  if (apmSeries) named.push({ name: "dd_errors", provider: "datadog", points: apmSeries.errors, direction: "up" });

  const onsets = named.map((n) => ({
    name: n.name,
    provider: n.provider,
    onset: n.points.length ? detectOnset(n.points, { splitAt: req.splitAt, direction: n.direction }) : emptyOnset("no-data"),
  }));
  const first = earliestOnset(onsets);
  const firstMover = first ? { name: first.name, provider: onsets.find((o) => o.name === first.name)!.provider, onset_at: first.onset.onset_at! } : null;

  // Lead/lag: who moved first (onset delta) and how tightly the signals co-move
  // (Pearson r at lag 0) over the window where both systems actually have data.
  const leadLag: JoinReport["lead_lag"] = [];
  const primary = named[0];
  const primaryOnset = onsets[0]?.onset;
  if (primary && req.primary && primaryOnset?.detected) {
    for (let k = 1; k < named.length; k++) {
      const other = named[k]!;
      const o = onsets[k]!.onset;
      if (!o.detected) continue;
      const from = Math.max(req.since, minT(other.points), minT(primary.points));
      const grid = (s: Point[]): number[] => densify(s, from, req.until, req.bucketMs).map((p) => p.v);
      const r = pearson(grid(primary.points), grid(other.points));
      const delta = minutesBetween(o.onset_at, primaryOnset.onset_at) ?? 0; // >0 ⇒ other moved first
      leadLag.push(delta >= 0
        ? { leader: other.name, follower: primary.name, lag_minutes: delta, r: r === null ? 0 : Math.round(r * 1000) / 1000 }
        : { leader: primary.name, follower: other.name, lag_minutes: -delta, r: r === null ? 0 : Math.round(r * 1000) / 1000 });
    }
  }

  const edgeStats = edgeSeries ? summarizeEdge(edgeSeries, req.splitAt) : null;
  const apmStats = apmSeries ? summarizeApm(apmSeries, req.splitAt) : null;
  const { locus, evidence } = classifyLocus(edgeStats, apmStats, onsets, req.primary?.name ?? null);

  const extra: Record<string, unknown> = {};
  for (const k of Object.keys(req.extra ?? {})) extra[k] = (run.values as Record<string, unknown>)[k];

  return {
    onsets, first_mover: firstMover, lead_lag: leadLag, edge: edgeStats, apm: apmStats,
    locus, locus_evidence: evidence, outcomes: run.outcomes, confidence_penalty: run.confidence_penalty, extra,
  };
}

const minT = (s: Point[]): number => s.reduce((m, p) => (p.t < m ? p.t : m), Number.POSITIVE_INFINITY);

function rate(n: number, d: number): number {
  return d > 0 ? Math.round((n / d) * 10_000) / 10_000 : 0;
}
const after = (s: Point[], t: number): Point[] => s.filter((p) => p.t >= t);
const before = (s: Point[], t: number): Point[] => s.filter((p) => p.t < t);

function summarizeEdge(e: EdgeSeries, splitAt: number): EdgeStats {
  const inc5 = sumSeries(after(e.edge5xx, splitAt));
  const incTot = sumSeries(after(e.total, splitAt));
  const incEdgeOnly = sumSeries(after(e.edgeOnly5xx, splitAt));
  const minutes = Math.max(1, after(e.total, splitAt).length);
  return {
    incident_requests: incTot,
    incident_5xx: inc5,
    incident_5xx_rate: rate(inc5, incTot),
    baseline_5xx_rate: rate(sumSeries(before(e.edge5xx, splitAt)), sumSeries(before(e.total, splitAt))),
    edge_only_share: rate(incEdgeOnly, inc5),
    top_colo: e.top5xxColos[0]?.key ?? null,
    top_country: e.top5xxCountries[0]?.key ?? null,
    top_path: e.top5xxPaths[0]?.key ?? null,
    failing_requests_per_minute: Math.round(inc5 / minutes),
  };
}

function summarizeApm(a: ApmSeries, splitAt: number): ApmStats {
  const incE = sumSeries(after(a.errors, splitAt));
  const incH = sumSeries(after(a.hits, splitAt));
  return {
    incident_errors: Math.round(incE),
    incident_hits: Math.round(incH),
    incident_error_rate: rate(incE, incH),
    baseline_error_rate: rate(sumSeries(before(a.errors, splitAt)), sumSeries(before(a.hits, splitAt))),
    query: a.queries.errors,
  };
}

/**
 * Failure locus from the joined evidence:
 *  - edge   : ≥50% of incident 5xx produced by Cloudflare without an origin 5xx
 *  - origin : origin 5xx rate jumped (≥2× baseline and ≥1%) but APM errors did not
 *  - app    : APM error rate jumped (≥2× baseline and ≥0.5%) — the service itself is failing
 *  - provider: only the provider's own signal moved
 */
export function classifyLocus(
  edge: EdgeStats | null,
  apm: ApmStats | null,
  onsets: JoinReport["onsets"],
  primaryName: string | null,
): { locus: Locus; evidence: string[] } {
  const ev: string[] = [];
  const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
  const edgeJump = edge !== null && edge.incident_5xx_rate >= 0.01 && edge.incident_5xx_rate >= 2 * edge.baseline_5xx_rate;
  const apmJump = apm !== null && apm.incident_error_rate >= 0.005 && apm.incident_error_rate >= 2 * apm.baseline_error_rate;
  if (edge) ev.push(`Cloudflare 5xx rate ${pct(edge.incident_5xx_rate)} vs baseline ${pct(edge.baseline_5xx_rate)}; edge-only share ${pct(edge.edge_only_share)}`);
  if (apm) ev.push(`Datadog error rate ${pct(apm.incident_error_rate)} vs baseline ${pct(apm.baseline_error_rate)} (${apm.incident_errors} errors)`);
  if (edge && edgeJump && edge.edge_only_share >= 0.5) return { locus: "edge", evidence: [...ev, "majority of 5xx never reached origin → edge/WAF/Worker/52x"] };
  if (apmJump) return { locus: "app", evidence: [...ev, "service error rate ≥2× baseline → application/origin code path"] };
  if (edgeJump) return { locus: "origin", evidence: [...ev, "origin returned the 5xx but APM error rate did not jump → origin infra / LB / un-instrumented path"] };
  const primaryOnset = onsets.find((o) => o.name === primaryName)?.onset;
  if (primaryOnset?.detected) return { locus: "provider", evidence: [...ev, `only ${primaryName} moved beyond baseline`] };
  return { locus: "unknown", evidence: ev.length ? ev : ["no cross-system signal available"] };
}

/** Minutes from the first mover's onset to a reference instant (e.g. alert / incident creation). */
export function detectionLagMinutes(report: JoinReport, referenceIso: string | null): number | null {
  return report.first_mover ? minutesBetween(report.first_mover.onset_at, referenceIso) : null;
}
