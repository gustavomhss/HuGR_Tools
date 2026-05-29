import type {
  CampaignEventData,
  IndicatorRecord,
  AttackSurfaceIssue,
  EnrichedDomainIoc,
  EnrichedIpIoc,
  InfrastructurePattern,
  ExposureAssessment,
  IntelligenceBrief,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";

// ─── Format helpers ──────────────────────────────────────────────

export function buildCampaignOverview(event: CampaignEventData): string {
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

export function buildIocRows(iocs: (EnrichedDomainIoc | EnrichedIpIoc)[]): Record<string, string>[] {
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

export function buildInfraRows(patterns: InfrastructurePattern[]): Record<string, string>[] {
  return patterns.map(p => ({
    "Provider / ASN": p.provider_or_asn,
    "IOC Count": String(p.ioc_count),
    "Country": p.country,
    "Indicator Values":
      p.indicators.slice(0, 3).join(", ") +
      (p.indicators.length > 3 ? ` (+${p.indicators.length - 3} more)` : ""),
  }));
}

export function buildExposureRows(issues: AttackSurfaceIssue[]): Record<string, string>[] {
  return issues.map(issue => ({
    "Issue ID": issue.id,
    "Severity": issue.severity,
    "Hostname / IP": issue.hostname || issue.ip || "-",
    "Issue Type": issue.type,
    "Discovered": issue.discovered,
  }));
}

export function buildOutputContent(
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

export function buildHints(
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
