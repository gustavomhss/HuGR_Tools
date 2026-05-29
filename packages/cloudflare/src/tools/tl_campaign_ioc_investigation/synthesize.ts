import type {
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

// ─── Transform helpers ───────────────────────────────────────────

export function classifyIocs(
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

export function enrichDomainIocs(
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

export function enrichIpIocs(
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

export function buildExposureAssessment(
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

export function buildIntelligenceBrief(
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
