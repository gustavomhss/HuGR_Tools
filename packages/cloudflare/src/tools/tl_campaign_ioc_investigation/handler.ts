import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { CampaignIocInvestigationInput } from "./schema.js";
import type {
  CampaignIocInvestigationParams,
  CampaignEventData,
  IndicatorRecord,
  DomainIntelRecord,
  IpIntelRecord,
  AttackSurfaceIssue,
  EnrichedDomainIoc,
  EnrichedIpIoc,
  InfrastructurePattern,
  ExposureAssessment,
  IntelligenceBrief,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchCampaignEvent(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  eventId: string,
): Promise<CampaignEventData> {
  const resp = await ctx.provider.get<CampaignEventData>(
    `/accounts/${accountId}/cloudforce-one/events/${eventId}`,
  );
  return resp.result;
}

async function fetchCampaignIndicators(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<IndicatorRecord[]> {
  const resp = await ctx.provider.get<IndicatorRecord[]>(
    `/accounts/${accountId}/cloudforce-one/events/indicators`,
  );
  return resp.result ?? [];
}

async function fetchDomainIntel(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  domains: string[],
): Promise<DomainIntelRecord[]> {
  const queryParams: Record<string, string> = {};
  if (domains.length > 0) queryParams.domain = domains.join(",");
  const resp = await ctx.provider.get<DomainIntelRecord[]>(`/accounts/${accountId}/intel/domain`, queryParams);
  return resp.result ?? [];
}

async function fetchIpIntel(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  ips: string[],
): Promise<IpIntelRecord[]> {
  const queryParams: Record<string, string> = {};
  if (ips.length > 0) queryParams.ipv4 = ips.join(",");
  const resp = await ctx.provider.get<IpIntelRecord[]>(`/accounts/${accountId}/intel/ip`, queryParams);
  return resp.result ?? [];
}

async function fetchAttackSurfaceIssues(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<{ issues: AttackSurfaceIssue[]; total_count: number }> {
  const resp = await ctx.provider.get<{ issues: AttackSurfaceIssue[]; total_count: number }>(
    `/accounts/${accountId}/intel/attack-surface-report/issues`,
  );
  return resp.result;
}

// ─── Transform helpers ───────────────────────────────────────────

function classifyIocs(
  indicators: IndicatorRecord[],
  eventId: string,
  maxDomain: number,
  maxIp: number,
): { domain_iocs: IndicatorRecord[]; ip_iocs: IndicatorRecord[] } {
  const filtered = indicators.filter(ind => ind.event_ids.includes(eventId));
  const domainTypes = new Set(["domain", "hostname", "fqdn"]);
  const ipTypes = new Set(["ip", "ipv4", "ipv6"]);
  const rawDomainIocs: IndicatorRecord[] = [];
  const ip_iocs: IndicatorRecord[] = [];

  for (const ind of filtered) {
    if (domainTypes.has(ind.type)) {
      rawDomainIocs.push(ind);
    } else if (ind.type === "url") {
      try {
        const hostname = new URL(ind.value).hostname;
        rawDomainIocs.push({ ...ind, value: hostname });
      } catch {
        // Skip malformed URLs
      }
    } else if (ipTypes.has(ind.type)) {
      ip_iocs.push(ind);
    }
  }

  return {
    domain_iocs: rawDomainIocs.slice(0, maxDomain),
    ip_iocs: ip_iocs.slice(0, maxIp),
  };
}

function enrichDomainIocs(
  domainIocs: IndicatorRecord[],
  domainIntelList: DomainIntelRecord[],
): EnrichedDomainIoc[] {
  return domainIocs.map(ioc => {
    const match = domainIntelList.find(
      d => d.domain.toLowerCase() === ioc.value.toLowerCase(),
    );
    return {
      ...ioc,
      domain_intel: match ?? null,
      ...(match ? {} : { unenriched: true }),
    };
  });
}

function enrichIpIocs(
  ipIocs: IndicatorRecord[],
  ipIntelList: IpIntelRecord[],
): EnrichedIpIoc[] {
  return ipIocs.map(ioc => {
    const match = ipIntelList.find(i => i.ip === ioc.value);
    return {
      ...ioc,
      ip_intel: match ?? null,
      ...(match ? {} : { unenriched: true }),
    };
  });
}

function buildExposureAssessment(
  enrichedDomainIocs: EnrichedDomainIoc[],
  enrichedIpIocs: EnrichedIpIoc[],
  issues: AttackSurfaceIssue[],
): ExposureAssessment {
  const domainValues = new Set(enrichedDomainIocs.map(d => d.value.toLowerCase()));
  const ipValues = new Set(enrichedIpIocs.map(i => i.value));

  const exposed_issues = issues.filter(
    issue =>
      (issue.hostname && domainValues.has(issue.hostname.toLowerCase())) ||
      (issue.ip && ipValues.has(issue.ip)),
  );

  const total_iocs = enrichedDomainIocs.length + enrichedIpIocs.length;
  const exposure_score =
    total_iocs > 0 ? Math.round((exposed_issues.length / total_iocs) * 100) : 0;

  const nonLow = new Set(["critical", "high", "medium"]);
  return {
    exposed_issues,
    total_iocs,
    exposure_score,
    by_severity: {
      critical: exposed_issues.filter(i => (i.severity ?? "low") === "critical"),
      high: exposed_issues.filter(i => (i.severity ?? "low") === "high"),
      medium: exposed_issues.filter(i => (i.severity ?? "low") === "medium"),
      low: exposed_issues.filter(i => !nonLow.has(i.severity ?? "low")),
    },
  };
}

function buildInfrastructurePatterns(
  enrichedDomainIocs: EnrichedDomainIoc[],
  enrichedIpIocs: EnrichedIpIoc[],
): InfrastructurePattern[] {
  const domainGroups = new Map<string, { indicators: string[]; country: string }>();
  for (const d of enrichedDomainIocs) {
    const key = d.domain_intel?.hosting_provider ?? "Unknown";
    if (!domainGroups.has(key)) domainGroups.set(key, { indicators: [], country: "-" });
    domainGroups.get(key)!.indicators.push(d.value);
  }

  const ipGroups = new Map<string, { indicators: string[]; country: string }>();
  for (const i of enrichedIpIocs) {
    const key = i.ip_intel?.asn_description ?? "Unknown ASN";
    const country = i.ip_intel?.country_code ?? "-";
    if (!ipGroups.has(key)) ipGroups.set(key, { indicators: [], country });
    ipGroups.get(key)!.indicators.push(i.value);
  }

  const patterns: InfrastructurePattern[] = [
    ...[...domainGroups.entries()].map(([k, v]) => ({
      provider_or_asn: k,
      ioc_count: v.indicators.length,
      indicators: v.indicators,
      country: v.country,
    })),
    ...[...ipGroups.entries()].map(([k, v]) => ({
      provider_or_asn: k,
      ioc_count: v.indicators.length,
      indicators: v.indicators,
      country: v.country,
    })),
  ];

  return patterns.sort((a, b) => b.ioc_count - a.ioc_count);
}

function buildIntelligenceBrief(
  enrichedDomainIocs: EnrichedDomainIoc[],
  enrichedIpIocs: EnrichedIpIoc[],
  exposureAssessment: ExposureAssessment,
  campaignEvent: CampaignEventData,
): IntelligenceBrief {
  const infrastructure_patterns = buildInfrastructurePatterns(
    enrichedDomainIocs,
    enrichedIpIocs,
  );

  const recommendations: string[] = [];
  if (exposureAssessment.exposed_issues.length > 0) {
    recommendations.push(
      `Block ${exposureAssessment.exposed_issues.length} confirmed exposed IOCs in firewall and WAF rules immediately`,
    );
  }
  if (campaignEvent.severity === "critical") {
    recommendations.push(
      "Escalate to security leadership — critical severity threat actor campaign",
    );
  }
  for (const pattern of infrastructure_patterns) {
    if (pattern.ioc_count >= 2) {
      recommendations.push(
        `Investigate ${pattern.provider_or_asn} hosting cluster — ${pattern.ioc_count} IOCs share infrastructure (possible campaign hosting provider)`,
      );
    }
  }
  recommendations.push(
    `Add all ${exposureAssessment.total_iocs} campaign IOCs to threat feed blocklist and detection rules`,
  );

  const all_iocs = [...enrichedDomainIocs, ...enrichedIpIocs].sort((a, b) => {
    if (b.confidence !== a.confidence) return b.confidence - a.confidence;
    return new Date(b.last_seen).getTime() - new Date(a.last_seen).getTime();
  });

  return { all_iocs, infrastructure_patterns, recommendations };
}

// ─── Format helpers ──────────────────────────────────────────────

function buildCampaignOverview(event: CampaignEventData): string {
  return [
    `Name: ${event.name}`,
    `Description: ${event.description}`,
    `Severity: ${event.severity}`,
    `Threat Actor: ${event.threat_actor}`,
    `Target Industries: ${event.target_industries.join(", ") || "N/A"}`,
    `Created: ${event.created}`,
    `Updated: ${event.updated}`,
    `Tags: ${event.tags.join(", ") || "N/A"}`,
  ].join("\n");
}

function buildIocRows(iocs: (EnrichedDomainIoc | EnrichedIpIoc)[]): Record<string, string>[] {
  return iocs.map(ioc => {
    const score =
      "domain_intel" in ioc
        ? String(ioc.domain_intel?.risk_score ?? "-")
        : String((ioc as EnrichedIpIoc).ip_intel?.threat_score ?? "-");
    return {
      "Indicator": ioc.value,
      "Type": ioc.type,
      "Confidence": `${ioc.confidence}%`,
      "Last Seen": ioc.last_seen,
      "Risk / Threat Score": score,
      "Tags": ioc.tags.join(", "),
    };
  });
}

function buildInfraRows(patterns: InfrastructurePattern[]): Record<string, string>[] {
  return patterns.map(p => ({
    "Provider / ASN": p.provider_or_asn,
    "IOC Count": String(p.ioc_count),
    "Country": p.country,
    "Indicator Values":
      p.indicators.slice(0, 3).join(", ") +
      (p.indicators.length > 3 ? ` (+${p.indicators.length - 3} more)` : ""),
  }));
}

function buildExposureRows(issues: AttackSurfaceIssue[]): Record<string, string>[] {
  return issues.map(issue => ({
    "Issue ID": issue.id,
    "Severity": issue.severity,
    "Hostname / IP": issue.hostname || issue.ip || "-",
    "Issue Type": issue.type,
    "Discovered": issue.discovered,
  }));
}

function buildOutputContent(
  contextLine: string,
  campaignEvent: CampaignEventData,
  shownIocs: (EnrichedDomainIoc | EnrichedIpIoc)[],
  brief: IntelligenceBrief,
  exposureAssessment: ExposureAssessment,
): string {
  const iocRows = buildIocRows(shownIocs);
  const infraRows = buildInfraRows(brief.infrastructure_patterns);
  const exposureRows = buildExposureRows(exposureAssessment.exposed_issues);

  const iocSection =
    iocRows.length > 0
      ? formatCSV(
          ["Indicator", "Type", "Confidence", "Last Seen", "Risk / Threat Score", "Tags"],
          iocRows,
        )
      : "No domain or IP IOCs identified in this campaign.";

  const infraSection =
    infraRows.length > 0
      ? formatCSV(
          ["Provider / ASN", "IOC Count", "Country", "Indicator Values"],
          infraRows,
        )
      : "No infrastructure patterns identified.";

  const exposureSection =
    exposureRows.length > 0
      ? formatCSV(
          ["Issue ID", "Severity", "Hostname / IP", "Issue Type", "Discovered"],
          exposureRows,
        )
      : "No attack surface exposure detected.";

  const recommendations = brief.recommendations.map(r => `- ${r}`).join("\n");

  return [
    contextLine,
    "",
    "## Campaign Overview",
    buildCampaignOverview(campaignEvent),
    "",
    "## Indicators of Compromise",
    iocSection,
    "",
    "## Infrastructure Analysis",
    infraSection,
    "",
    "## Attack Surface Exposure",
    exposureSection,
    "",
    "## Defensive Recommendations",
    recommendations,
  ].join("\n");
}

function buildHints(
  exposureAssessment: ExposureAssessment,
  domain_iocs: IndicatorRecord[],
  ip_iocs: IndicatorRecord[],
  campaignEvent: CampaignEventData,
  allIocs: (EnrichedDomainIoc | EnrichedIpIoc)[],
  degraded: string[],
): string[] {
  const hints: string[] = [
    "IOC type routing: type in ['domain', 'hostname', 'fqdn', 'url'] -> domain enrichment via /intel/domain; type in ['ip', 'ipv4', 'ipv6'] -> IP enrichment via /intel/ip",
    "Attack surface severity levels: critical, high, medium, low — issues at critical or high severity in Attack Surface Exposure require immediate remediation",
    "Domain risk_score range: 0 (clean) to 100 (high risk) — scores above 70 indicate known malicious or suspicious infrastructure",
    "Additional per-IOC enrichment available via /accounts/{account_id}/intel/whois (WHOIS registration) and /accounts/{account_id}/intel/dns (passive DNS history) — not included in this call to stay within API budget",
  ];

  if (exposureAssessment.exposed_issues.length > 0) {
    hints.push(
      `${exposureAssessment.exposed_issues.length} attack surface issues match campaign IOCs — internal exposure confirmed, block IOCs immediately and review exposed assets`,
    );
  }
  if (domain_iocs.length === 0 && ip_iocs.length === 0) {
    hints.push(
      "No enrichable domain or IP IOCs found in campaign event — verify event_id is correct or check if indicators are stored under a specific dataset_id",
    );
  }
  if (campaignEvent.severity === "critical") {
    hints.push(
      "Critical severity campaign detected — initiate incident response protocol and escalate to security leadership",
    );
  }
  const unenrichedCount = allIocs.filter(ioc => ioc.unenriched === true).length;
  if (unenrichedCount > 0) {
    hints.push(
      `${unenrichedCount} IOCs could not be enriched — may indicate newly registered infrastructure, private IP space, or API enrichment quota exceeded`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const campaignIocInvestigationHandler = async (
  rawParams: CampaignIocInvestigationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as CampaignIocInvestigationParams;

  // Step 1: Fetch critical endpoints (sequential)
  const campaignEvent = await fetchCampaignEvent(ctx, params.account_id, params.event_id);
  if (!campaignEvent) throw noDataError("Campaign", `event ${params.event_id}`);

  const indicators = await fetchCampaignIndicators(ctx, params.account_id);

  // Step 2: Classify IOCs (t2)
  const maxDomain = params.max_domain_iocs ?? 10;
  const maxIp = params.max_ip_iocs ?? 10;
  const { domain_iocs, ip_iocs } = classifyIocs(
    indicators,
    params.event_id,
    maxDomain,
    maxIp,
  );

  // Step 3: Parallel enrichment (c3, c4, c5)
  const [r3, r4, r5] = await Promise.allSettled([
    fetchDomainIntel(ctx, params.account_id, domain_iocs.map(d => d.value)),
    fetchIpIntel(ctx, params.account_id, ip_iocs.map(i => i.value)),
    fetchAttackSurfaceIssues(ctx, params.account_id),
  ]);

  const domainIntelList: DomainIntelRecord[] =
    r3.status === "fulfilled" ? r3.value : [];
  const ipIntelList: IpIntelRecord[] =
    r4.status === "fulfilled" ? r4.value : [];
  const surfaceIssues: AttackSurfaceIssue[] =
    r5.status === "fulfilled" ? (r5.value.issues ?? []) : [];

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("DomainIntel");
  if (r4.status === "rejected") degraded.push("IpIntel");
  if (r5.status === "rejected") degraded.push("AttackSurface");

  // Steps t3–t6: Transform
  const enrichedDomainIocs = enrichDomainIocs(domain_iocs, domainIntelList);
  const enrichedIpIocs = enrichIpIocs(ip_iocs, ipIntelList);
  const exposureAssessment = buildExposureAssessment(
    enrichedDomainIocs,
    enrichedIpIocs,
    surfaceIssues,
  );
  const brief = buildIntelligenceBrief(
    enrichedDomainIocs,
    enrichedIpIocs,
    exposureAssessment,
    campaignEvent,
  );

  // Step 4: Format output
  const maxIocs = getMaxResults("concise");
  const total = brief.all_iocs.length;
  const shownIocs = brief.all_iocs.slice(0, maxIocs);

  const contextLine =
    `Campaign ${params.event_id}: ${total} IOCs extracted ` +
    `(${enrichedDomainIocs.length} domain, ${enrichedIpIocs.length} IP), ` +
    `${exposureAssessment.exposed_issues.length} matched attack surface — ` +
    `exposure score ${exposureAssessment.exposure_score}%`;

  const rawContent = buildOutputContent(
    contextLine,
    campaignEvent,
    shownIocs,
    brief,
    exposureAssessment,
  );

  const budget = getTokenBudget("concise");
  const { content, pagination } = enforceTokenBudget(
    rawContent, budget, total, shownIocs.length, 0,
  );

  // Step 5: Hints
  const hints = buildHints(
    exposureAssessment,
    domain_iocs,
    ip_iocs,
    campaignEvent,
    brief.all_iocs,
    degraded,
  );

  return { content, hints, pagination };
};

// Suppress unused import warning
void CampaignIocInvestigationInput;
