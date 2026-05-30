import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { BgpAnomalyInvestigationInput } from "./schema.js";
import type {
  BgpAnomalyInvestigationParams,
  RouteStats,
  Pfx2AsEntry,
  HijackEvent,
  LeakEvent,
  AspaRecord,
  PrefixWithRpki,
  LegitimacyResult,
  OrgImpactEntry,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchRouteStats(
  ctx: ToolContext<CloudflareClient>,
  params: BgpAnomalyInvestigationParams,
): Promise<CloudflareResponse<{ stats: RouteStats }>> {
  return ctx.provider.get<{ stats: RouteStats }>("/radar/bgp/routes/stats", {
    asn: String(params.asn),
    dateRange: params.date_range,
  });
}

async function fetchPfx2As(
  ctx: ToolContext<CloudflareClient>,
  params: BgpAnomalyInvestigationParams,
): Promise<CloudflareResponse<{ pfx2as: Pfx2AsEntry[] }>> {
  return ctx.provider.get<{ pfx2as: Pfx2AsEntry[] }>("/radar/bgp/routes/pfx2as", {
    asn: String(params.asn),
    dateRange: params.date_range,
  });
}

async function fetchHijackEvents(
  ctx: ToolContext<CloudflareClient>,
  params: BgpAnomalyInvestigationParams,
): Promise<CloudflareResponse<{ events: HijackEvent[] }>> {
  return ctx.provider.get<{ events: HijackEvent[] }>("/radar/bgp/hijacks/events", {
    involvedAsn: String(params.asn),
    dateRange: params.date_range,
  });
}

async function fetchLeakEvents(
  ctx: ToolContext<CloudflareClient>,
  params: BgpAnomalyInvestigationParams,
): Promise<CloudflareResponse<{ events: LeakEvent[] }>> {
  return ctx.provider.get<{ events: LeakEvent[] }>("/radar/bgp/leaks/events", {
    involvedAsn: String(params.asn),
    dateRange: params.date_range,
  });
}

async function fetchAspaSnapshot(
  ctx: ToolContext<CloudflareClient>,
  params: BgpAnomalyInvestigationParams,
): Promise<CloudflareResponse<{ data: AspaRecord[] }>> {
  return ctx.provider.get<{ data: AspaRecord[] }>("/radar/bgp/rpki/aspa/snapshot", {
    asn: String(params.asn),
  });
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeLegitimacy(
  hijackCount: number,
  leakCount: number,
  rpkiValid: boolean,
): LegitimacyResult {
  if (hijackCount === 0 && leakCount === 0 && rpkiValid) {
    return {
      legitimacy: "LEGITIMATE",
      recommendation: "No anomalies detected. BGP routing appears normal. RPKI ASPA is valid.",
      hijackCount, leakCount, rpkiValid,
    };
  }
  if (hijackCount > 0) {
    return {
      legitimacy: "SUSPICIOUS",
      recommendation: "Hijack events detected. Verify route origin authorization and contact upstream providers immediately.",
      hijackCount, leakCount, rpkiValid,
    };
  }
  if (leakCount > 0 && hijackCount === 0) {
    return {
      legitimacy: "SUSPICIOUS",
      recommendation: "Route leak events detected. Review BGP route filtering policies and apply strict path validation with peers.",
      hijackCount, leakCount, rpkiValid,
    };
  }
  return {
    legitimacy: "UNDETERMINED",
    recommendation: "No routing events detected but RPKI ASPA not confirmed. Deploy ASPA records to validate provider relationships.",
    hijackCount, leakCount, rpkiValid,
  };
}

// ─── Format helpers ───────────────────────────────────────────────

function formatStatsTable(stats: RouteStats): string {
  const rows: Record<string, string>[] = [
    { "Metric": "Total Routes", "Value": String(stats.total_routes) },
    { "Metric": "Total Prefixes", "Value": String(stats.total_prefixes) },
    { "Metric": "Total ASes", "Value": String(stats.total_ases) },
    { "Metric": "IPv4 Prefixes", "Value": String(stats.ipv4_prefixes) },
    { "Metric": "IPv6 Prefixes", "Value": String(stats.ipv6_prefixes) },
  ];
  return formatCSV(["Metric", "Value"], rows);
}

function formatPrefixRpkiTable(prefixes: PrefixWithRpki[]): string {
  if (prefixes.length === 0) return "No prefixes announced by this ASN.";
  const rows: Record<string, string>[] = prefixes.map((p) => ({
    "Prefix": p.prefix,
    "Origin ASN": String(p.origin_asn),
    "Peer Count": String(p.peer_count),
    "RPKI Status": p.rpki_status,
    "RPKI Providers": p.rpki_providers.join(", "),
    "AFI Limit": p.rpki_afi_limit ?? "N/A",
  }));
  return formatCSV(
    ["Prefix", "Origin ASN", "Peer Count", "RPKI Status", "RPKI Providers", "AFI Limit"],
    rows,
  );
}

function formatHijackTable(events: HijackEvent[]): string {
  if (events.length === 0) return "No hijack events detected.";
  const rows: Record<string, string>[] = events.map((e) => ({
    "Event ID": String(e.id),
    "Timestamp": e.timestamp,
    "Prefix": e.prefix,
    "Hijacker ASN": String(e.hijacker_asn),
    "Victim ASN": String(e.victim_asn),
    "Confidence Score": String(e.confidence_score),
    "Peers Seen": String(e.peer_seen_count),
    "Duration (min)": String(e.duration),
    "Stale": String(e.is_stale),
  }));
  return formatCSV(
    ["Event ID", "Timestamp", "Prefix", "Hijacker ASN", "Victim ASN", "Confidence Score", "Peers Seen", "Duration (min)", "Stale"],
    rows,
  );
}

function formatLeakTable(events: LeakEvent[]): string {
  if (events.length === 0) return "No route leak events detected.";
  const rows: Record<string, string>[] = events.map((e) => ({
    "Event ID": String(e.id),
    "Timestamp": e.timestamp,
    "Prefix": e.prefix,
    "Leaker ASN": String(e.leaker_asn),
    "Origin ASN": String(e.origin_asn),
    "Upstream ASN": String(e.upstream_asn),
    "Peer Count": String(e.peer_count),
    "Confidence Score": String(e.confidence_score),
  }));
  return formatCSV(
    ["Event ID", "Timestamp", "Prefix", "Leaker ASN", "Origin ASN", "Upstream ASN", "Peer Count", "Confidence Score"],
    rows,
  );
}

function formatOrgImpactTable(impact: OrgImpactEntry[]): string {
  if (impact.length === 0) return "No organization prefixes specified or impacted.";
  const rows: Record<string, string>[] = impact.map((p) => ({
    "Prefix": p.prefix,
    "Origin ASN": String(p.origin_asn),
    "Peer Count": String(p.peer_count),
    "Impacted": "true",
  }));
  return formatCSV(
    ["Prefix", "Origin ASN", "Peer Count", "Impacted"],
    rows,
  );
}

function buildSummaryKV(
  params: BgpAnomalyInvestigationParams,
  prefixCount: number,
  legitimacy: LegitimacyResult,
  orgImpactCount: number,
): string {
  return [
    `ASN: ${params.asn}`,
    `Date Range: ${params.date_range}`,
    `Legitimacy: ${legitimacy.legitimacy}`,
    `Hijack Events: ${legitimacy.hijackCount}`,
    `Leak Events: ${legitimacy.leakCount}`,
    `RPKI ASPA Valid: ${legitimacy.rpkiValid}`,
    `Announced Prefixes: ${prefixCount}`,
    `Org Impacted Prefixes: ${orgImpactCount}`,
  ].join("\n");
}

function buildHints(
  asn: number,
  legitimacy: LegitimacyResult,
  orgImpactCount: number,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Confidence scores range from 0 to 100; events with score >= 80 are considered high-confidence anomalies",
    "RPKI ASPA (Autonomous System Provider Authorization) validates upstream provider relationships between ASNs, not individual prefix origin via ROA",
    "Route leak events indicate traffic forwarded to unintended peers due to misconfigured or absent route filters",
    "Hijack events indicate unauthorized origination of another AS's IP prefix in BGP announcements",
    "Peer count reflects how many Cloudflare Radar BGP peers observed the route announcement globally",
  ];
  if (legitimacy.hijackCount > 0) {
    hints.push(`${legitimacy.hijackCount} hijack event(s) detected involving ASN ${asn} — review hijacker and victim ASN details and verify route origin authorization immediately`);
  }
  if (legitimacy.leakCount > 0) {
    hints.push(`${legitimacy.leakCount} route leak event(s) detected for ASN ${asn} — the leaker ASN forwarded routes to peers outside its intended routing policy`);
  }
  if (!legitimacy.rpkiValid) {
    hints.push(`RPKI ASPA validation not confirmed for ASN ${asn} — deploying ASPA records to declare authorized upstream providers is recommended`);
  }
  if (orgImpactCount > 0) {
    hints.push(`${orgImpactCount} organization-owned prefix(es) are involved in detected routing anomalies — immediate review of address space is required`);
  }
  if (legitimacy.hijackCount === 0 && legitimacy.leakCount === 0 && legitimacy.rpkiValid) {
    hints.push(`No anomalies detected and RPKI ASPA is valid — BGP routing for ASN ${asn} appears legitimate within the selected time window`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const bgpAnomalyInvestigationHandler = async (
  rawParams: BgpAnomalyInvestigationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as BgpAnomalyInvestigationParams;

  // Step 1: CRITICAL calls in parallel
  const [r1, r2] = await Promise.allSettled([
    fetchRouteStats(ctx, params),
    fetchPfx2As(ctx, params),
  ]);
  if (r1.status === "rejected") throw noDataError("Radar", "BGP route stats");
  if (r2.status === "rejected") throw noDataError("Radar", "BGP prefix-to-AS mapping");

  const routeStats = r1.value.result.stats;
  const pfx2as: Pfx2AsEntry[] = r2.value.result.pfx2as ?? [];

  // Step 2: ENRICHMENT calls in parallel
  const [r3, r4, r5] = await Promise.allSettled([
    fetchHijackEvents(ctx, params),
    fetchLeakEvents(ctx, params),
    fetchAspaSnapshot(ctx, params),
  ]);
  const degraded: string[] = [];
  const hijackRaw: HijackEvent[] = r3.status === "fulfilled" ? r3.value.result.events ?? [] : [];
  const leakRaw: LeakEvent[] = r4.status === "fulfilled" ? r4.value.result.events ?? [] : [];
  const aspaData: AspaRecord[] = r5.status === "fulfilled" ? r5.value.result.data ?? [] : [];
  if (r3.status === "rejected") degraded.push("HijackEvents");
  if (r4.status === "rejected") degraded.push("LeakEvents");
  if (r5.status === "rejected") degraded.push("AspaSnapshot");

  // t1: asnPrefixes
  const asnPrefixes = pfx2as.filter((p) => p.origin_asn === params.asn);
  const asnPrefixSet = new Set(asnPrefixes.map((p) => p.prefix));

  // t2: hijackEvents
  const hijackEvents = hijackRaw
    .filter((e) => e.hijacker_asn === params.asn || e.victim_asn === params.asn || asnPrefixSet.has(e.prefix))
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  // t3: leakEvents
  const leakEvents = leakRaw
    .filter((e) => e.leaker_asn === params.asn || e.origin_asn === params.asn || asnPrefixSet.has(e.prefix))
    .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

  // t4: prefixesWithRpki
  const aspaRecord = aspaData.find((d) => d.asn === params.asn);
  const prefixesWithRpki: PrefixWithRpki[] = asnPrefixes.map((p) => ({
    ...p,
    rpki_status: aspaRecord?.status ?? "NOT_FOUND",
    rpki_providers: aspaRecord?.providers ?? [],
    rpki_afi_limit: aspaRecord?.afi_limit ?? null,
  }));

  // t5: legitimacy
  const legitimacy = computeLegitimacy(
    hijackEvents.length,
    leakEvents.length,
    aspaRecord !== undefined && aspaRecord.status === "valid",
  );

  // t6: org impact
  const orgPrefixes = params.org_prefixes ?? [];
  const orgPrefixSet = new Set(orgPrefixes);
  const orgImpactedPrefixes: OrgImpactEntry[] = orgPrefixes.length > 0
    ? asnPrefixes.filter((p) => orgPrefixSet.has(p.prefix)).map((p): OrgImpactEntry => ({ ...p, is_impacted: true }))
    : [];

  // Step 4: Format output
  const maxPrefixes = getMaxResults("concise");
  const shownPrefixes = prefixesWithRpki.slice(0, maxPrefixes);
  const contextLine = `BGP anomaly investigation for ASN ${params.asn} over ${params.date_range} — ${prefixesWithRpki.length} announced prefixes analyzed, legitimacy: ${legitimacy.legitimacy}`;
  const summaryKV = buildSummaryKV(params, prefixesWithRpki.length, legitimacy, orgImpactedPrefixes.length);

  const content = [
    contextLine, "",
    "## BGP Investigation Summary", summaryKV, "",
    `## Announced Prefixes with RPKI Status (${shownPrefixes.length} of ${prefixesWithRpki.length})`,
    formatPrefixRpkiTable(shownPrefixes), "",
    "## Route Statistics", formatStatsTable(routeStats), "",
    "## Hijack Events", formatHijackTable(hijackEvents), "",
    "## Route Leak Events", formatLeakTable(leakEvents), "",
    "## Organization Address Space Impact", formatOrgImpactTable(orgImpactedPrefixes), "",
    "## Legitimacy Determination & Recommendation",
    `Legitimacy: ${legitimacy.legitimacy}`,
    `Recommendation: ${legitimacy.recommendation}`,
  ].join("\n");

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, prefixesWithRpki.length, shownPrefixes.length, 0,
  );

  const hints = buildHints(params.asn, legitimacy, orgImpactedPrefixes.length, degraded);

  return { content: trimmed, hints, pagination };
};

// Suppress unused import warning — BgpAnomalyInvestigationInput is the registered schema
void BgpAnomalyInvestigationInput;
