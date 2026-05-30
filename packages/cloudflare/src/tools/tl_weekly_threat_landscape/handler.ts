import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { WeeklyThreatLandscapeInput } from "./schema.js";
import type { WeeklyThreatLandscapeParams } from "./types.js";
import type {
  L3TimeseriesResponse,
  L7TimeseriesResponse,
  BGPHijackResponse,
  BGPLeakResponse,
  BGPHijackEvent,
  BGPLeakEvent,
  BGPMergedEvent,
  OutageAnnotation,
  OutageEntry,
  TopAttackEntry,
  TopTargetEntry,
  WoWEntry,
  OutageResponse,
  TopAttacksResponse,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Helpers ─────────────────────────────────────────────────────

function computeWoWDateRange(dateRange: string): string {
  const match = dateRange.match(/^(\d+)([a-zA-Z]+)$/);
  if (!match) return dateRange;
  return `${parseInt(match[1]!, 10) * 2}${match[2]!}`;
}

function splitSerieFromSerie0(
  endTimeStr: string,
  serie0: Record<string, string[]>,
): { current: Record<string, number>; previous: Record<string, number> } {
  const splitPoint = new Date(endTimeStr).getTime() - 7 * 24 * 60 * 60 * 1000;
  const timestamps: string[] = serie0.timestamps ?? [];
  const current: Record<string, number> = {};
  const previous: Record<string, number> = {};
  for (const [key, values] of Object.entries(serie0)) {
    if (key === "timestamps") continue;
    let curr = 0;
    let prev = 0;
    for (let i = 0; i < timestamps.length; i++) {
      const val = parseFloat(values[i] ?? "0") || 0;
      if (new Date(timestamps[i]!).getTime() >= splitPoint) curr += val;
      else prev += val;
    }
    current[key] = curr;
    previous[key] = prev;
  }
  return { current, previous };
}

function computeWoWEntries(
  current: Record<string, number>,
  previous: Record<string, number>,
): WoWEntry[] {
  const currentTotal = Object.values(current).reduce((s, v) => s + v, 0);
  const previousTotal = Object.values(previous).reduce((s, v) => s + v, 0);
  const entries: WoWEntry[] = Object.keys(current).map((key) => {
    const currentPct = currentTotal > 0 ? Math.round(((current[key] ?? 0) / currentTotal) * 1000) / 10 : 0;
    const previousPct = previousTotal > 0 ? Math.round(((previous[key] ?? 0) / previousTotal) * 1000) / 10 : 0;
    const wowDelta =
      previousPct > 0 ? Math.round(((currentPct - previousPct) / previousPct) * 1000) / 10 : null;
    return { key, current_pct: currentPct, previous_pct: previousPct, wow_delta: wowDelta };
  });
  return entries.sort((a, b) => b.current_pct - a.current_pct);
}

function mergeBGPEvents(
  hijacks: BGPHijackEvent[],
  leaks: BGPLeakEvent[],
  limit: number,
  asnInfo?: Array<{ asn: number; org_name: string; country_code: string }>,
): BGPMergedEvent[] {
  const asnLookup = new Map((asnInfo ?? []).map((a) => [a.asn, a]));
  const hijackMapped: BGPMergedEvent[] = hijacks.map((e) => ({
    type: "hijack",
    asn: e.hijacker_asn,
    asName: asnLookup.get(e.hijacker_asn)?.org_name ?? `AS${e.hijacker_asn}`,
    country: e.hijacker_country,
    eventDateStart: e.min_hijack_ts,
    eventDateEnd: e.max_hijack_ts ?? null,
    prefixCount: e.prefixes.length,
    confidence: String(e.confidence_score),
  }));
  const leakMapped: BGPMergedEvent[] = leaks.map((e) => ({
    type: "route_leak",
    asn: e.leak_asn,
    asName: asnLookup.get(e.leak_asn)?.org_name ?? `AS${e.leak_asn}`,
    country: e.countries?.[0] ?? "unknown",
    eventDateStart: e.detected_ts,
    eventDateEnd: e.finished ? e.max_ts : null,
    prefixCount: e.prefix_count,
    confidence: String(e.leak_type),
  }));
  const merged = [...hijackMapped, ...leakMapped];
  merged.sort((a, b) => b.eventDateStart.localeCompare(a.eventDateStart));
  return merged.slice(0, limit);
}

function mapOutages(annotations: OutageAnnotation[]): OutageEntry[] {
  const entries = annotations.map((a) => ({
    id: a.id,
    name: a.description || a.outage.outageType,
    locations: (a.locationsDetails ?? []).map((l) => l.name).join(", "),
    scope: a.scope ?? a.outage.outageType,
    sector: a.outage.outageCause,
    eventType: a.eventType,
    startDate: a.startDate,
    endDate: a.endDate ?? null,
    description: a.description,
  }));
  return entries.sort((a, b) => b.startDate.localeCompare(a.startDate));
}

function mapTopTargets(top0: TopAttackEntry[], limit: number): TopTargetEntry[] {
  return top0
    .map((e) => ({
      rank: e.rank,
      originCountry: e.originCountryAlpha2,
      targetCountry: e.targetCountryAlpha2,
      attackVolume: e.value,
    }))
    .sort((a, b) => a.rank - b.rank)
    .slice(0, limit);
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchL3Timeseries(
  ctx: ToolContext<CloudflareClient>,
  dateRange: string,
  location?: string[],
): Promise<CloudflareResponse<L3TimeseriesResponse>> {
  const q: Record<string, string> = { dateRange };
  if (location && location.length > 0) q.location = location.join(",");
  return ctx.provider.get<L3TimeseriesResponse>("/radar/attacks/layer3/timeseries_groups/vector", q);
}

async function fetchL7Timeseries(
  ctx: ToolContext<CloudflareClient>,
  dateRange: string,
  location?: string[],
  industry?: string[],
): Promise<CloudflareResponse<L7TimeseriesResponse>> {
  const q: Record<string, string> = { dateRange };
  if (location && location.length > 0) q.location = location.join(",");
  if (industry && industry.length > 0) q.industry = industry.join(",");
  return ctx.provider.get<L7TimeseriesResponse>("/radar/attacks/layer7/timeseries_groups/http_method", q);
}

async function fetchBGPHijacks(
  ctx: ToolContext<CloudflareClient>,
  params: WeeklyThreatLandscapeParams,
): Promise<CloudflareResponse<BGPHijackResponse>> {
  const q: Record<string, string> = { dateRange: params.date_range ?? "7d" };
  if (params.location && params.location.length > 0) q.involvedCountry = params.location.join(",");
  q.per_page = String(params.top_limit ?? 10);
  return ctx.provider.get<BGPHijackResponse>("/radar/bgp/hijacks/events", q);
}

async function fetchBGPLeaks(
  ctx: ToolContext<CloudflareClient>,
  params: WeeklyThreatLandscapeParams,
): Promise<CloudflareResponse<BGPLeakResponse>> {
  const q: Record<string, string> = { dateRange: params.date_range ?? "7d" };
  if (params.location && params.location.length > 0) q.involvedCountry = params.location.join(",");
  q.per_page = String(params.top_limit ?? 10);
  return ctx.provider.get<BGPLeakResponse>("/radar/bgp/leaks/events", q);
}

async function fetchOutages(
  ctx: ToolContext<CloudflareClient>,
  params: WeeklyThreatLandscapeParams,
): Promise<CloudflareResponse<OutageResponse>> {
  const q: Record<string, string> = { dateRange: params.date_range ?? "7d" };
  if (params.location && params.location.length > 0) q.location = params.location.join(",");
  return ctx.provider.get<OutageResponse>("/radar/annotations/outages", q);
}

async function fetchTopAttacks(
  ctx: ToolContext<CloudflareClient>,
  params: WeeklyThreatLandscapeParams,
): Promise<CloudflareResponse<TopAttacksResponse>> {
  const q: Record<string, string> = { dateRange: params.date_range ?? "7d" };
  if (params.location && params.location.length > 0) q.location = params.location.join(",");
  if (params.industry && params.industry.length > 0) q.industry = params.industry.join(",");
  q.limit = String(params.top_limit ?? 10);
  return ctx.provider.get<TopAttacksResponse>("/radar/attacks/layer7/top/attacks", q);
}

// ─── Output formatters ────────────────────────────────────────────

function buildReportSections(
  l3Wow: WoWEntry[],
  l7Wow: WoWEntry[],
  bgpEvents: BGPMergedEvent[],
  outages: OutageEntry[],
  topTargets: TopTargetEntry[],
  maxResults: number,
): string {
  const fmtDelta = (d: number | null) =>
    d !== null ? `${d >= 0 ? "+" : ""}${d}%` : "N/A";

  const l3Headers = ["Attack Vector", "Current Week %", "Prior Week %", "WoW Change"];
  const l3Rows: Record<string, string>[] = l3Wow.slice(0, maxResults).map((e) => ({
    "Attack Vector": e.key,
    "Current Week %": `${e.current_pct}%`,
    "Prior Week %": `${e.previous_pct}%`,
    "WoW Change": fmtDelta(e.wow_delta),
  }));
  const l3Csv = l3Rows.length > 0
    ? formatCSV(l3Headers, l3Rows)
    : "(no data)";

  const l7Headers = ["HTTP Method", "Current Week %", "Prior Week %", "WoW Change"];
  const l7Rows: Record<string, string>[] = l7Wow.slice(0, maxResults).map((e) => ({
    "HTTP Method": e.key,
    "Current Week %": `${e.current_pct}%`,
    "Prior Week %": `${e.previous_pct}%`,
    "WoW Change": fmtDelta(e.wow_delta),
  }));
  const l7Csv = l7Rows.length > 0
    ? formatCSV(l7Headers, l7Rows)
    : "(no data)";

  const bgpHeaders = ["Type", "ASN", "AS Name", "Country", "Event Start", "Prefixes Affected", "Confidence"];
  const bgpRows: Record<string, string>[] = bgpEvents.map((e) => ({
    "Type": e.type,
    "ASN": String(e.asn),
    "AS Name": e.asName,
    "Country": e.country,
    "Event Start": e.eventDateStart,
    "Prefixes Affected": String(e.prefixCount),
    "Confidence": e.confidence,
  }));
  const bgpCsv = bgpRows.length > 0
    ? formatCSV(bgpHeaders, bgpRows)
    : "(no events)";

  const outagesList = outages.length > 0
    ? outages
        .map((o) => `- ${o.name} [${o.locations}] (${o.eventType}, ${o.startDate}): ${o.description}`)
        .join("\n")
    : "(no outages)";

  const topHeaders = ["Rank", "Origin Country", "Target Country", "Attack Volume"];
  const topRows: Record<string, string>[] = topTargets.map((t) => ({
    "Rank": String(t.rank),
    "Origin Country": t.originCountry,
    "Target Country": t.targetCountry,
    "Attack Volume": t.attackVolume,
  }));
  const topCsv = topRows.length > 0
    ? formatCSV(topHeaders, topRows)
    : "(no data)";

  return [
    `## Layer 3 (Network) Attack Trends\n${l3Csv}`,
    `## Layer 7 (Application) Attack Trends\n${l7Csv}`,
    `## BGP Anomaly Events\n${bgpCsv}`,
    `## Internet Outages & Traffic Anomalies\n${outagesList}`,
    `## Top Attacked Targets (L7)\n${topCsv}`,
  ].join("\n\n");
}

function buildHints(
  bgpHijackCount: number,
  bgpLeakCount: number,
  outageCount: number,
  l3WoWDeltaMax: number,
  l7WoWDeltaMax: number,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Cloudflare Radar analytics are global by default. Use the 'location' parameter with ISO 3166-1 alpha-2 codes to scope results to specific regions.",
    "Week-over-week deltas are computed by internally doubling the date_range window (e.g., 7d → 14d query) and splitting the timeseries into two equal halves — no separate prior-week API calls are made.",
    "BGP hijack confidence levels: LOW = detected by few peers, MEDIUM = corroborated by multiple peers, HIGH = widely observed with strong routing evidence.",
    "Radar outage annotations may lag real-time by 10–30 minutes as Cloudflare validates anomaly signals before publishing.",
  ];
  if (bgpHijackCount > 0) {
    hints.push(
      `${bgpHijackCount} BGP hijack event(s) detected this week. Review the affected ASNs and validate your own BGP route originations against the hijacker ASNs listed.`,
    );
  }
  if (bgpLeakCount > 0) {
    hints.push(
      `${bgpLeakCount} BGP route leak event(s) detected this week. Traffic to affected prefixes may have been transiently misdirected through unauthorized ASNs.`,
    );
  }
  if (l3WoWDeltaMax > 50) {
    hints.push(
      `L3 attack volume increased by over ${l3WoWDeltaMax}% week-over-week. Network-layer DDoS risk is elevated — verify volumetric scrubbing capacity and upstream filtering.`,
    );
  }
  if (l7WoWDeltaMax > 50) {
    hints.push(
      `L7 attack volume increased by over ${l7WoWDeltaMax}% week-over-week. Review WAF rules, rate-limiting thresholds, and bot management configurations.`,
    );
  }
  if (outageCount > 3) {
    hints.push(
      `${outageCount} internet outage events recorded this week. Cross-reference affected regions with your own traffic anomaly data for correlated impact.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ──────────────────────────────────────────────────────

export const weeklyThreatLandscapeHandler = async (
  rawParams: WeeklyThreatLandscapeParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as WeeklyThreatLandscapeParams;

  // Step 1: Fetch all 6 endpoints in parallel
  const wowDateRange = computeWoWDateRange(params.date_range ?? "7d");
  const [r1, r2, r3, r4, r5, r6] = await Promise.allSettled([
    fetchL3Timeseries(ctx, wowDateRange, params.location),
    fetchL7Timeseries(ctx, wowDateRange, params.location, params.industry),
    fetchBGPHijacks(ctx, params),
    fetchBGPLeaks(ctx, params),
    fetchOutages(ctx, params),
    fetchTopAttacks(ctx, params),
  ]);

  // CRITICAL checks — throw if any critical endpoint failed
  if (r1.status === "rejected") throw noDataError("L3 timeseries", "Radar API");
  if (r2.status === "rejected") throw noDataError("L7 timeseries", "Radar API");
  if (r3.status === "rejected") throw noDataError("BGP hijacks", "Radar API");
  if (r5.status === "rejected") throw noDataError("outages", "Radar API");
  if (r6.status === "rejected") throw noDataError("top attacks", "Radar API");

  // ENRICHMENT: c4 (BGP leaks) degrades gracefully
  const degraded: string[] = [];
  const leakData: BGPLeakResponse =
    r4.status === "fulfilled"
      ? r4.value.result
      : { asn_info: [], events: [] };
  if (r4.status === "rejected") degraded.push("BGP Route Leaks");

  // Step 2: Transform
  const l3Resp = r1.value.result;
  const l7Resp = r2.value.result;
  const hijackResp = r3.value.result;
  const outageResp = r5.value.result;
  const topResp = r6.value.result;

  const l3Split = splitSerieFromSerie0(
    l3Resp.meta.dateRange[0]!.endTime,
    l3Resp.serie_0 as unknown as Record<string, string[]>,
  );
  const l7Split = splitSerieFromSerie0(
    l7Resp.meta.dateRange[0]!.endTime,
    l7Resp.serie_0 as unknown as Record<string, string[]>,
  );
  const l3Wow = computeWoWEntries(l3Split.current, l3Split.previous);
  const l7Wow = computeWoWEntries(l7Split.current, l7Split.previous);
  const allAsnInfo = [...(hijackResp.asn_info ?? []), ...(leakData.asn_info ?? [])];
  const bgpEvents = mergeBGPEvents(hijackResp.events, leakData.events, params.top_limit ?? 10, allAsnInfo);
  const outages = mapOutages(outageResp.annotations);
  const topTargets = mapTopTargets(topResp.top_0, params.top_limit ?? 10);

  // Meta aggregation
  const bgpHijackCount = hijackResp.events.length;
  const bgpLeakCount = leakData.events.length;
  const outageCount = outages.length;
  const l3WoWDeltaMax = l3Wow.length > 0 ? Math.max(...l3Wow.map((r) => r.wow_delta ?? 0)) : 0;
  const l7WoWDeltaMax = l7Wow.length > 0 ? Math.max(...l7Wow.map((r) => r.wow_delta ?? 0)) : 0;

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const dateRangeParam = params.date_range ?? "7d";
  const contextLine = `Weekly threat landscape for ${dateRangeParam} — ${bgpHijackCount} BGP hijack events, ${bgpLeakCount} route leak events, ${outageCount} outages recorded`;
  const sections = buildReportSections(l3Wow, l7Wow, bgpEvents, outages, topTargets, maxResults);
  const total = l3Wow.length + l7Wow.length + bgpEvents.length + outages.length + topTargets.length;
  const rawContent = `${contextLine}\n\n${sections}`;
  const { content, pagination } = enforceTokenBudget(rawContent, budget, total, total, 0);

  // Step 4: Hints
  const hints = buildHints(bgpHijackCount, bgpLeakCount, outageCount, l3WoWDeltaMax, l7WoWDeltaMax, degraded);

  return { content, hints, pagination };
};

// Ensure schema import is referenced (prevents tree-shaking of validation)
void WeeklyThreatLandscapeInput;
