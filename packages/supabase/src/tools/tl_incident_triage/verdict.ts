// supabase_incident_triage — incident protocol layer.
// Supabase API analytics (5xx/min) → onset vs in-window baseline → error
// concentration by Supabase surface (PostgREST / Auth / Storage / Functions /
// Realtime) → Cloudflare + Datadog join → memory → $ impact → root cause.

import type { ToolContext } from "@hugr/kernel/tool";
import {
  applyPenalty, crossSystemJoin, estimateImpact, formatCount, formatUsd, joinPhrase, minutesBetween,
  normalizeRoute, rememberAndMatch, resolveFingerprintStore, resolveIncidentSources, shortIso, statusMixFromCounts, topCounts,
  type CorrelateConfig, type FingerprintStore, type IncidentVerdict, type Point,
} from "@hugr-datadog/shared/incident/protocol";
import type { AnalyticsRow, EnrichedErrorEntry, JoinedFunctionStat } from "./types.js";

export const TOOL = "supabase_incident_triage";
const MIN = 60_000;

export type Surface = "POSTGREST_DB" | "AUTH" | "STORAGE" | "EDGE_FUNCTION" | "REALTIME" | "API";

/** Map a request path to the Supabase surface that served it. */
export function surfaceOf(path: string | null | undefined): Surface {
  const p = (path ?? "").toLowerCase();
  if (p.startsWith("/rest/v1") || p.startsWith("/graphql/v1") || p.startsWith("/pg")) return "POSTGREST_DB";
  if (p.startsWith("/auth/v1")) return "AUTH";
  if (p.startsWith("/storage/v1")) return "STORAGE";
  if (p.startsWith("/functions/v1")) return "EDGE_FUNCTION";
  if (p.startsWith("/realtime")) return "REALTIME";
  return "API";
}

/** Supabase analytics timestamps arrive as ISO strings or epoch s/ms/µs numbers. */
export function parseTs(ts: string | number): number {
  if (typeof ts === "number" || /^\d+$/.test(String(ts))) {
    const n = Number(ts);
    return n > 1e14 ? Math.floor(n / 1000) : n > 1e11 ? n : n * 1000;
  }
  return Date.parse(ts);
}

export type TriageCode = "SERVER_ERROR_INCIDENT" | "CLIENT_ERROR_SURGE" | "FUNCTION_DEGRADED" | "HEALTHY";

export interface SupabaseVerdict {
  verdict: IncidentVerdict;
  code: TriageCode;
  rootCause: Surface | "CLOUDFLARE_EDGE" | "NONE";
  projectRef: string;
  mode: string;
  topPath: string | null;
  topPathShare: number;
  topStatus: number | null;
  failed5xx: number;
  total: number;
  worstFunction: JoinedFunctionStat | null;
  config: CorrelateConfig | undefined;
}

/**
 * Run the protocol for one Supabase project window.
 * @param ctx tool context
 * @param args fetched analytics rows, error logs, function stats, window and config
 */
export async function buildSupabaseVerdict(
  ctx: ToolContext<unknown>,
  args: { projectRef: string; mode: string; rows: AnalyticsRow[]; errors: EnrichedErrorEntry[]; functions: JoinedFunctionStat[]; since: number; until: number; config: CorrelateConfig | undefined },
): Promise<SupabaseVerdict> {
  const now = ctx.clock?.now() ?? args.until;
  const windowMin = Math.max(1, (args.until - args.since) / MIN);
  const splitAt = args.until - Math.max(15, Math.round(windowMin / 3)) * MIN;
  const pts5xx: Point[] = args.rows.map((r) => ({ t: parseTs(r.timestamp), v: Number(r["5xx_count"]) || 0 })).filter((p) => Number.isFinite(p.t));
  const spacing = inferBucket(pts5xx.map((p) => p.t));
  const failed5xx = args.rows.reduce((a, r) => a + (Number(r["5xx_count"]) || 0), 0);
  const failed4xx = args.rows.reduce((a, r) => a + (Number(r["4xx_count"]) || 0), 0);
  const total = args.rows.reduce((a, r) => a + (Number(r.total_requests) || 0), 0);

  const sources = resolveIncidentSources(ctx.user as { extras?: Record<string, unknown> } | undefined, ctx.extras);
  const join = await crossSystemJoin({
    since: args.since, until: args.until, splitAt, bucketMs: spacing, config: args.config, sources,
    primary: { name: "supabase_5xx", provider: "supabase", points: pts5xx },
  });

  // Concentration: which path / status / surface owns the errors.
  const serverErrors = args.errors.filter((e) => (e.status_code ?? 0) >= 500);
  const pool = serverErrors.length ? serverErrors : args.errors;
  const byPath = topCounts(pool.map((e) => (e.path ? normalizeRoute(e.path) : null)), 3);
  const byStatus = topCounts(pool.map((e) => (e.status_code !== null ? String(e.status_code) : null)), 3);
  const topPath = byPath[0]?.value ?? null;
  const worstFunction = [...args.functions].sort((a, b) => b.error_rate - a.error_rate || b.error_count - a.error_count)[0] ?? null;

  const rate5 = total > 0 ? failed5xx / total : 0;
  const rate4 = total > 0 ? failed4xx / total : 0;
  const code: TriageCode = args.mode === "edge_function"
    ? (worstFunction && worstFunction.performance_status === "DEGRADED" ? "FUNCTION_DEGRADED" : "HEALTHY")
    : rate5 >= 0.01 || (join.onsets[0]?.onset.detected && failed5xx >= 20) ? "SERVER_ERROR_INCIDENT"
    : rate4 >= 0.05 ? "CLIENT_ERROR_SURGE" : "HEALTHY";
  const rootCause: SupabaseVerdict["rootCause"] = join.locus === "edge" ? "CLOUDFLARE_EDGE"
    : code === "FUNCTION_DEGRADED" ? "EDGE_FUNCTION"
    : code === "HEALTHY" ? "NONE" : surfaceOf(topPath);

  const primaryOnset = join.onsets[0]?.onset;
  const base = Math.min(0.95, 0.4
    + (primaryOnset?.detected ? 0.2 : 0)
    + ((byPath[0]?.share ?? 0) >= 0.5 ? 0.15 : 0)
    + (args.errors.length > 0 || args.functions.length > 0 ? 0.1 : 0)
    + (join.locus === "app" || join.locus === "edge" || join.locus === "origin" ? 0.1 : 0));
  const confidence = applyPenalty(base, join.confidence_penalty);

  const startedAt = join.first_mover?.onset_at ?? primaryOnset?.onset_at ?? null;
  const lastBucket = pts5xx.length ? pts5xx.reduce((a, b) => (b.t > a.t ? b : a)) : null;
  const affected = code === "FUNCTION_DEGRADED" && worstFunction ? worstFunction.error_count : failed5xx;
  const impact = estimateImpact({
    affected_requests: affected,
    duration_minutes: startedAt ? Math.max(0, minutesBetween(startedAt, now) ?? 0) : null,
    failing_requests_per_minute: lastBucket ? Math.round((lastBucket.v / (spacing / MIN)) * 10) / 10 : null,
    rates: { usd_per_request: args.config?.usd_per_request, usd_per_user: args.config?.usd_per_user, usd_per_minute: args.config?.usd_per_minute },
    env: ctx.env,
    extra_assumptions: ["affected_requests = Supabase 5xx in the window (4xx excluded: usually caller errors)."],
  });

  const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
  const conc = topPath ? ` concentrated in ${topPath} (${rootCause}, ${pct(byPath[0]!.share)} of sampled errors${byStatus[0] ? `, mostly ${byStatus[0].value}` : ""})` : "";
  const fn = worstFunction ? ` worst function ${worstFunction.name}: ${worstFunction.error_rate}% errors, p99 ${worstFunction.p99_duration_ms} ms` : "";
  const decision = `Supabase project ${args.projectRef}: ${code}`
    + `${startedAt ? ` since ${shortIso(startedAt)}${primaryOnset?.delta_pct != null ? ` (${primaryOnset.delta_pct >= 0 ? "+" : ""}${Math.round(primaryOnset.delta_pct * 100)}% vs baseline)` : ""}` : ""} — `
    + (args.mode === "edge_function" ? `${fn || " no function stats"}` : `${formatCount(failed5xx)} 5xx of ${formatCount(total)} requests (${pct(rate5)})${conc}`)
    + `; ${joinPhrase(join)}; root cause ${rootCause}; ~${formatUsd(impact.usd_estimate)} so far`
    + `${impact.usd_per_hour_if_sustained ? `, ~${formatUsd(impact.usd_per_hour_if_sustained)}/h if sustained` : ""} (${impact.severity}); confidence ${confidence.toFixed(2)}.`;
  const hypothesis = rootCause === "POSTGREST_DB" ? `Database pressure (pool exhaustion, lock contention or a slow query) behind ${topPath ?? "PostgREST"} is returning ${byStatus[0]?.value ?? "5xx"}; freeing connections/killing the blocker restores the API.`
    : rootCause === "EDGE_FUNCTION" ? `Edge function ${worstFunction?.name ?? surfaceSlug(topPath) ?? "?"} regressed (errors/latency); redeploying its previous version restores it.`
    : rootCause === "AUTH" ? "GoTrue (auth) is failing or rate-limiting; check auth config/rate limits and the SMTP/OAuth provider it depends on."
    : rootCause === "STORAGE" ? "Storage API failures — bucket policy, object size limits or the storage backend."
    : rootCause === "CLOUDFLARE_EDGE" ? "Errors are produced at the Cloudflare edge in front of the app, not by Supabase."
    : rootCause === "NONE" ? "No server-side incident in this window." : "Generic API failure; pull the raw edge logs to locate the failing route.";

  const memory = await rememberAndMatch(
    { tool: TOOL, error_class: byStatus[0]?.value ?? code, route: topPath, status_mix: statusMixFromCounts({ "500": failed5xx, "400": failed4xx, "200": Math.max(0, total - failed5xx - failed4xx) }), locus: join.locus, service: args.projectRef, extra: { surface: rootCause } },
    `${code}/${rootCause}: ${topPath ?? "-"}`,
    { store: resolveFingerprintStore(ctx.env, ctx.extras?.["fingerprintStore"] as FingerprintStore | undefined), nowIso: new Date(now).toISOString() },
  );

  return {
    code, rootCause, projectRef: args.projectRef, mode: args.mode, topPath, topPathShare: byPath[0]?.share ?? 0, topStatus: byStatus[0] ? Number(byStatus[0].value) : null,
    failed5xx, total, worstFunction, config: args.config,
    verdict: {
      decision, hypothesis, verdict_code: `${code}/${rootCause}`, confidence, confidence_base: Math.round(base * 100) / 100,
      onset: { started_at: startedAt, vs_reference_minutes: startedAt ? minutesBetween(startedAt, now) : null, reference: "now", first_mover: join.first_mover?.name ?? null },
      join, memory, impact, degraded: join.outcomes,
    },
  };
}

/** "/functions/v1/send-email" → "send-email". */
export function surfaceSlug(path: string | null): string | null {
  const m = /^\/functions\/v1\/([^/]+)/.exec(path ?? "");
  return m ? m[1]! : null;
}

function inferBucket(ts: number[]): number {
  const s = [...ts].sort((a, b) => a - b);
  const gaps: number[] = [];
  for (let i = 1; i < s.length; i++) if (s[i]! > s[i - 1]!) gaps.push(s[i]! - s[i - 1]!);
  if (gaps.length === 0) return MIN;
  gaps.sort((a, b) => a - b);
  return Math.max(MIN, gaps[Math.floor(gaps.length / 2)]!);
}
