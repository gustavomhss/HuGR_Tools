import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { BatchIntelligenceEnrichmentInput } from "./schema.js";
import type {
  BatchIntelligenceEnrichmentParams,
  IpIntelResponse,
  DomainIntelResponse,
  Cf1EventsResponse,
  BrandAlertsResponse,
  EnrichedIndicator,
  BrandAlertEntry,
  ClassificationStats,
  BrandMonitoringStats,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { sanitizeForError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void BatchIntelligenceEnrichmentInput;

// ─── Constants ────────────────────────────────────────────────────

const IPV4_REGEX = /^(\d{1,3}\.){3}\d{1,3}$/;
const IPV6_REGEX = /^[0-9a-fA-F:]+$/;

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchIpIntel(
  ctx: ToolContext<CloudflareClient>,
  ip: string,
): Promise<CloudflareResponse<IpIntelResponse["result"]>> {
  return ctx.provider.get<IpIntelResponse["result"]>("/accounts/{account_id}/intel/ip", { ipv4: ip });
}

async function fetchDomainIntel(
  ctx: ToolContext<CloudflareClient>,
  domains: string[],
): Promise<CloudflareResponse<NonNullable<DomainIntelResponse["result"]>>> {
  const queryParams: Record<string, string> = {};
  domains.forEach((d, i) => { queryParams[`domain[${i}]`] = d; });
  return ctx.provider.get<NonNullable<DomainIntelResponse["result"]>>("/accounts/{account_id}/intel/domain/bulk", queryParams);
}

async function fetchCf1Events(
  ctx: ToolContext<CloudflareClient>,
  pageSize: number,
): Promise<CloudflareResponse<NonNullable<Cf1EventsResponse["result"]>>> {
  return ctx.provider.get<NonNullable<Cf1EventsResponse["result"]>>("/accounts/{account_id}/cloudforce-one/events", {
    per_page: String(pageSize),
  });
}

async function fetchBrandAlerts(
  ctx: ToolContext<CloudflareClient>,
  params: BatchIntelligenceEnrichmentParams,
): Promise<CloudflareResponse<NonNullable<BrandAlertsResponse["result"]>>> {
  const queryParams: Record<string, string> = {
    per_page: String(params.page_size ?? 50),
  };
  if (params.start_time) queryParams.start_time = params.start_time;
  if (params.end_time) queryParams.end_time = params.end_time;
  return ctx.provider.get<NonNullable<BrandAlertsResponse["result"]>>("/accounts/{account_id}/brand-protection/alerts", queryParams);
}

// ─── Transformation helpers ───────────────────────────────────────

function splitIndicators(indicators: string[]): { ips: string[]; domains: string[] } {
  const ips: string[] = [];
  const domains: string[] = [];
  for (const ind of indicators) {
    if (IPV4_REGEX.test(ind) || IPV6_REGEX.test(ind)) {
      ips.push(ind);
    } else {
      domains.push(ind);
    }
  }
  return { ips, domains };
}

function classifyIndicator(riskTypes: Array<{ name: string }>, cf1Coverage: boolean): "confirmed_malicious" | "suspicious" | "benign" {
  if (riskTypes.length > 0) return "confirmed_malicious";
  if (cf1Coverage) return "suspicious";
  return "benign";
}

function computeEvidence(riskTypes: Array<{ name: string }>, cf1Coverage: boolean): string {
  if (riskTypes.length > 0) return riskTypes.map(r => r.name).join(", ");
  if (cf1Coverage) return "CF1 event coverage only";
  return "No risk signals";
}

function computeClassificationStats(indicators: EnrichedIndicator[]): ClassificationStats {
  const total = indicators.length;
  if (total === 0) {
    return { total: 0, confirmed_malicious: 0, suspicious: 0, benign: 0, cf1_coverage_count: 0, cf1_coverage_pct: "0.0" };
  }
  const confirmed_malicious = indicators.filter(i => i.classification === "confirmed_malicious").length;
  const suspicious = indicators.filter(i => i.classification === "suspicious").length;
  const benign = indicators.filter(i => i.classification === "benign").length;
  const cf1_coverage_count = indicators.filter(i => i.cf1_coverage).length;
  const cf1_coverage_pct = (cf1_coverage_count / total * 100).toFixed(1);
  return { total, confirmed_malicious, suspicious, benign, cf1_coverage_count, cf1_coverage_pct };
}

function computeBrandMonitoringStats(alerts: BrandAlertEntry[]): BrandMonitoringStats {
  const total = alerts.length;
  if (total === 0) {
    return { total: 0, verified: 0, refuted: 0, pending: 0, false_positive_rate: "0.0", alert_type_breakdown: {} };
  }
  const verified = alerts.filter(a => a.disposition === "verified").length;
  const refuted = alerts.filter(a => a.disposition === "refuted").length;
  const pending = total - verified - refuted;
  const false_positive_rate = (refuted / total * 100).toFixed(1);
  const alert_type_breakdown: Record<string, number> = {};
  for (const alert of alerts) {
    alert_type_breakdown[alert.alert_type] = (alert_type_breakdown[alert.alert_type] ?? 0) + 1;
  }
  return { total, verified, refuted, pending, false_positive_rate, alert_type_breakdown };
}

// ─── Handler ─────────────────────────────────────────────────────

export const batchIntelligenceEnrichmentHandler = async (
  rawParams: BatchIntelligenceEnrichmentParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as BatchIntelligenceEnrichmentParams;
  const mode = params.mode;
  const indicators = params.indicators ?? [];
  const pageSize = params.page_size ?? 50;
  const degraded: string[] = [];

  // ── Step 1: Fetch data ───────────────────────────────────────
  const { ips, domains } = mode === "brand_monitoring"
    ? { ips: [] as string[], domains: [] as string[] }
    : splitIndicators(indicators);

  const shouldFetchIp = mode === "ioc_enrichment" && ips.length > 0;
  const shouldFetchDomain = mode === "ioc_enrichment" && domains.length > 0;
  const shouldFetchBrand = mode === "brand_monitoring";

  const emptyIpResp: CloudflareResponse<IpIntelResponse["result"]> = { success: true, errors: [], messages: [], result: null };
  const emptyDomainResp: CloudflareResponse<NonNullable<DomainIntelResponse["result"]>> = { success: true, errors: [], messages: [], result: [] };
  const emptyCf1Resp: CloudflareResponse<NonNullable<Cf1EventsResponse["result"]>> = { success: true, errors: [], messages: [], result: [] };
  const emptyBrandResp: CloudflareResponse<NonNullable<BrandAlertsResponse["result"]>> = { success: true, errors: [], messages: [], result: [] };

  const [ipResults, domainResults, cf1Results, brandResults] = await Promise.allSettled([
    shouldFetchIp ? fetchIpIntel(ctx, ips[0] ?? "") : Promise.resolve(emptyIpResp),
    shouldFetchDomain ? fetchDomainIntel(ctx, domains) : Promise.resolve(emptyDomainResp),
    fetchCf1Events(ctx, pageSize),
    shouldFetchBrand ? fetchBrandAlerts(ctx, params) : Promise.resolve(emptyBrandResp),
  ]);

  const ipResponse = ipResults.status === "fulfilled" ? ipResults.value : emptyIpResp;
  const domainResponse = domainResults.status === "fulfilled" ? domainResults.value : emptyDomainResp;
  const cf1Response = cf1Results.status === "fulfilled" ? cf1Results.value : emptyCf1Resp;
  const brandResponse = brandResults.status === "fulfilled" ? brandResults.value : emptyBrandResp;

  if (ipResults.status === "rejected" && shouldFetchIp) degraded.push("ThreatIntelligence-IP");
  if (domainResults.status === "rejected" && shouldFetchDomain) degraded.push("ThreatIntelligence-Domain");
  if (cf1Results.status === "rejected") degraded.push("CloudforceOne");
  if (brandResults.status === "rejected" && shouldFetchBrand) degraded.push("BrandProtection");

  // ── Step 2: Transform ────────────────────────────────────────
  const cf1Events = cf1Response.result ?? [];

  // t2: Enrich IPs
  const enrichedIps: EnrichedIndicator[] = ips.map(ip => {
    const intel = (ipResponse.result?.ip === ip) ? ipResponse.result : null;
    const riskTypes = intel?.risk_types ?? [];
    const cf1Coverage = cf1Events.some(e => e.title.toLowerCase().includes(ip.toLowerCase()));
    return {
      value: ip,
      type: "ip" as const,
      risk_types: riskTypes,
      cf1_coverage: cf1Coverage,
      classification: classifyIndicator(riskTypes, cf1Coverage),
      evidence: computeEvidence(riskTypes, cf1Coverage),
      asn: intel?.asn ?? null,
      as_organization: intel?.as_organization ?? null,
      country: intel?.country ?? null,
      resolves_to_refs: [],
      popularity_rank: null,
      application: null,
    };
  });

  // t3: Enrich domains
  const domainResults2 = domainResponse.result ?? [];
  const enrichedDomains: EnrichedIndicator[] = domains.map(domain => {
    const intel = domainResults2.find(d => d.domain === domain) ?? null;
    const riskTypes = intel?.risk_types ?? [];
    const cf1Coverage = cf1Events.some(e => e.title.toLowerCase().includes(domain.toLowerCase()));
    return {
      value: domain,
      type: "domain" as const,
      risk_types: riskTypes,
      cf1_coverage: cf1Coverage,
      classification: classifyIndicator(riskTypes, cf1Coverage),
      evidence: computeEvidence(riskTypes, cf1Coverage),
      asn: null,
      as_organization: null,
      country: null,
      resolves_to_refs: intel?.resolves_to_refs ?? [],
      popularity_rank: intel?.popularity_rank ?? null,
      application: intel?.application ?? null,
    };
  });

  // t4: Merge
  const classifiedIndicators: EnrichedIndicator[] = [...enrichedIps, ...enrichedDomains];

  // t7: Aggregate stats
  const classificationStats = computeClassificationStats(classifiedIndicators);

  // t8/t9: Brand alerts
  const brandAlerts: BrandAlertEntry[] = mode === "brand_monitoring" ? (brandResponse.result ?? []) : [];
  const brandMonitoringStats = computeBrandMonitoringStats(brandAlerts);

  // ── Step 3: Format output ────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);

  const parts: string[] = [];
  const indicatorCount = indicators.length;
  const alertCount = brandAlerts.length;
  const contextLine = `Mode: ${sanitizeForError(mode)} | Processed ${indicatorCount} indicators | ${classifiedIndicators.length} classified | Brand alerts: ${alertCount}`;
  parts.push(contextLine);

  // Section 1: Enriched Indicators TABLE
  if (classifiedIndicators.length > 0) {
    const maxIndicators = getMaxResults("concise");
    const shownIndicators = classifiedIndicators.slice(0, maxIndicators);
    const indHeaders = ["Indicator", "Type", "Classification", "Risk Types", "CF1 Coverage", "Evidence"];
    const indRows: Record<string, string>[] = shownIndicators.map(i => ({
      "Indicator": i.value,
      "Type": i.type,
      "Classification": i.classification,
      "Risk Types": i.risk_types.map(r => r.name).join(", ") || "—",
      "CF1 Coverage": i.cf1_coverage ? "Yes" : "No",
      "Evidence": i.evidence,
    }));
    parts.push(`\n## Enriched Indicators\n\n${formatCSV(indHeaders, indRows)}`);
  } else if (mode === "ioc_enrichment") {
    parts.push("\n## Enriched Indicators\n\nNo indicators to display.");
  }

  // Section 2: Classification Summary KV_PAIRS
  parts.push(
    `\n## Classification Summary\n\nTotal: ${classificationStats.total}\nConfirmed Malicious: ${classificationStats.confirmed_malicious}\nSuspicious: ${classificationStats.suspicious}\nBenign: ${classificationStats.benign}\nCF1 Coverage Count: ${classificationStats.cf1_coverage_count}\nCF1 Coverage %: ${classificationStats.cf1_coverage_pct}%`
  );

  // Section 3: Brand Alert Analysis TABLE
  if (brandAlerts.length > 0) {
    const maxAlerts = getMaxResults("concise");
    const shownAlerts = brandAlerts.slice(0, maxAlerts);
    const alertHeaders = ["URL", "Alert Type", "Brand", "Status", "Disposition", "Created At"];
    const alertRows: Record<string, string>[] = shownAlerts.map(a => ({
      "URL": a.url,
      "Alert Type": a.alert_type,
      "Brand": a.brand,
      "Status": a.status,
      "Disposition": a.disposition,
      "Created At": a.created_at,
    }));
    parts.push(`\n## Brand Alert Analysis\n\n${formatCSV(alertHeaders, alertRows)}`);
  } else if (mode === "brand_monitoring") {
    parts.push("\n## Brand Alert Analysis\n\nNo brand alerts found in the specified time window.");
  }

  // Section 4: Brand Monitoring Statistics KV_PAIRS
  if (mode === "brand_monitoring") {
    const breakdown = Object.entries(brandMonitoringStats.alert_type_breakdown)
      .map(([k, v]) => `  ${k}: ${v}`)
      .join("\n");
    parts.push(
      `\n## Brand Monitoring Statistics\n\nTotal Alerts: ${brandMonitoringStats.total}\nVerified: ${brandMonitoringStats.verified}\nRefuted: ${brandMonitoringStats.refuted}\nPending: ${brandMonitoringStats.pending}\nFalse Positive Rate: ${brandMonitoringStats.false_positive_rate}%${breakdown ? `\nAlert Type Breakdown:\n${breakdown}` : ""}`
    );
  }

  // Degradation note
  if (degraded.length > 0) {
    parts.push(`\n> Partial data: ${degraded.join(", ")} API(s) unavailable — intel enrichment data may be incomplete`);
  }

  const content = parts.join("");
  const totalItems = Math.max(classifiedIndicators.length, brandAlerts.length, 1);
  const shownItems = Math.max(classifiedIndicators.length, brandAlerts.length, 0);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, shownItems, 0);

  // ── Step 4: Hints ─────────────────────────────────────────────
  const hints: string[] = [
    "IOC classification tiers: confirmed_malicious = active risk types returned by Cloudflare Intel; suspicious = CF1 event coverage present but no risk types; benign = no risk types and no CF1 coverage",
    "Cloudforce One coverage check uses title substring matching — indicators with CF1 coverage are already actively tracked by Cloudflare threat intelligence analysts",
    "Brand alert disposition values: verified = confirmed brand abuse instance, refuted = false positive, pending = awaiting analyst review",
    "Domain bulk endpoint accepts up to 50 domains per request — batches larger than 50 domains should be split across multiple calls",
  ];

  if (classificationStats.confirmed_malicious > 0) {
    hints.push(`${classificationStats.confirmed_malicious} indicators classified as confirmed malicious — prioritize these for immediate IOC feed update and threat actor attribution`);
  }

  const fpRate = parseFloat(brandMonitoringStats.false_positive_rate);
  if (fpRate > 30) {
    hints.push(`Brand monitoring false positive rate of ${brandMonitoringStats.false_positive_rate}% exceeds 30% threshold — review and refine query patterns to reduce alert fatigue`);
  }

  const coveragePct = parseFloat(classificationStats.cf1_coverage_pct);
  if (coveragePct < 20 && mode === "ioc_enrichment" && classificationStats.total > 0) {
    hints.push(`Only ${classificationStats.cf1_coverage_pct}% of enriched indicators have Cloudforce One coverage — consider submitting high-confidence malicious indicators via RFI for analyst investigation`);
  }

  if (classificationStats.total === 0 && mode === "ioc_enrichment") {
    hints.push("No indicators found in enrichment results — verify that the indicators array contains valid IPv4 addresses or fully-qualified domain names");
  }

  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};
