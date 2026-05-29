import type {
  ZoneInfo,
  RoutingStatus,
  ForwardingRule,
  CatchAllRule,
  DestinationAddress,
  RelevantDnsRecord,
  DnsAnalysis,
  RuleValidation,
  VerificationSummary,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";

// ─── Output section builders ──────────────────────────────────────

export function buildVerificationSummarySection(summary: VerificationSummary): string {
  const rows: Record<string, string>[] = [
    { "Check": "Zone Status", "Status": summary.zone_status, "Detail": summary.zone_name },
    { "Check": "Email Routing", "Status": summary.routing_enabled ? "ENABLED" : "DISABLED", "Detail": summary.routing_status },
    { "Check": "Forwarding Rules", "Status": String(summary.rules_count), "Detail": "" },
    {
      "Check": "Catch-All Rule",
      "Status": !summary.catch_all_available ? "UNAVAILABLE" : summary.catch_all_enabled ? "ENABLED" : "DISABLED",
      "Detail": "",
    },
    { "Check": "Destination Addresses", "Status": `${summary.verified_destinations}/${summary.total_destinations} verified`, "Detail": "" },
    { "Check": "MX Record", "Status": summary.mx_present ? "PRESENT" : "MISSING", "Detail": "" },
    { "Check": "SPF Record", "Status": summary.spf_present ? "PRESENT" : "MISSING", "Detail": "" },
    { "Check": "DMARC Record", "Status": summary.dmarc_present ? "PRESENT" : "MISSING", "Detail": "" },
    { "Check": "DNS Conflicts", "Status": String(summary.dns_conflicts_count), "Detail": "" },
  ];
  if (summary.expected_rules_validated) {
    rows.push({
      "Check": "Expected Rules",
      "Status": summary.missing_expected_rules === 0 ? "ALL MATCHED" : `${summary.missing_expected_rules} MISSING`,
      "Detail": "",
    });
  }
  const csv = formatCSV(["Check", "Status", "Detail"], rows);
  return `## Verification Summary\n\n${csv}`;
}

export function buildZoneRoutingSection(zoneInfo: ZoneInfo, routingStatus: RoutingStatus): string {
  const lines = [
    `Zone Name: ${zoneInfo.name}`,
    `Zone ID: ${zoneInfo.id}`,
    `Zone Status: ${zoneInfo.status}`,
    `Plan: ${zoneInfo.plan_name}`,
    `Routing Enabled: ${routingStatus.enabled}`,
    `Routing Status: ${routingStatus.status}`,
    `Routing Created: ${routingStatus.created}`,
    `Routing Modified: ${routingStatus.modified}`,
  ];
  return `## Zone & Routing Status\n\n${lines.join("\n")}`;
}

export function buildForwardingRulesSection(rules: ForwardingRule[], maxResults: number): string {
  if (rules.length === 0) {
    return `## Forwarding Rules\n\nNo forwarding rules configured.`;
  }
  const shown = rules.slice(0, maxResults);
  const rows: Record<string, string>[] = shown.map((r) => ({
    "Priority": String(r.priority),
    "Name": r.name,
    "Match Field": r.matcher_field ?? "",
    "Match Value": r.matcher_value ?? "",
    "Action": r.action_type ?? "",
    "Destination": r.action_destination ?? "",
    "Enabled": String(r.enabled),
  }));
  const csv = formatCSV(
    ["Priority", "Name", "Match Field", "Match Value", "Action", "Destination", "Enabled"],
    rows,
  );
  return `## Forwarding Rules\n\n${csv}`;
}

export function buildCatchAllSection(catchAllRule: CatchAllRule | null): string {
  if (!catchAllRule) {
    return `## Catch-All Rule\n\nStatus: UNAVAILABLE`;
  }
  const lines = [
    `Enabled: ${catchAllRule.enabled}`,
    `Action: ${catchAllRule.action_type ?? "none"}`,
    `Value: ${catchAllRule.action_value ?? "none"}`,
  ];
  return `## Catch-All Rule\n\n${lines.join("\n")}`;
}

export function buildDestinationAddressesSection(addresses: DestinationAddress[]): string {
  if (addresses.length === 0) {
    return `## Destination Addresses\n\nNo destination addresses configured.`;
  }
  const rows: Record<string, string>[] = addresses.map((a) => ({
    "Email": a.email,
    "Verified": a.verified ? "YES" : "NO",
    "Verified At": a.verified_at ?? "",
  }));
  const csv = formatCSV(["Email", "Verified", "Verified At"], rows);
  return `## Destination Addresses\n\n${csv}`;
}

export function buildDnsRecordsSection(records: RelevantDnsRecord[]): string {
  if (records.length === 0) {
    return `## DNS Records (MX & Authentication)\n\nNo MX or TXT records found.`;
  }
  const rows: Record<string, string>[] = records.map((r) => ({
    "Type": r.type,
    "Name": r.name,
    "Content": r.content,
    "TTL": String(r.ttl),
  }));
  const csv = formatCSV(["Type", "Name", "Content", "TTL"], rows);
  return `## DNS Records (MX & Authentication)\n\n${csv}`;
}

export function buildDnsAnalysisSection(analysis: DnsAnalysis): string {
  if (analysis.records.length === 0) {
    return `## DNS Configuration Analysis\n\nNo required DNS records to analyze.`;
  }
  const rows: Record<string, string>[] = analysis.records.map((r) => ({
    "Type": r.type,
    "Name": r.name,
    "Required Content": r.required_content,
    "Actual Content": r.actual_content ?? "",
    "Status": r.status,
  }));
  const csv = formatCSV(
    ["Type", "Name", "Required Content", "Actual Content", "Status"],
    rows,
  );
  return `## DNS Configuration Analysis\n\n${csv}`;
}

// ─── Hints builder ────────────────────────────────────────────────

export function buildHints(
  summary: VerificationSummary,
  catchAllRule: CatchAllRule | null,
  ruleValidation: RuleValidation[] | null,
  zoneName: string,
): string[] {
  const hints: string[] = [
    "Email routing requires MX records pointing to Cloudflare's mail servers and an SPF TXT record authorizing Cloudflare as a sender.",
    "Destination addresses must be verified via confirmation link before Cloudflare will forward emails to them.",
    "DMARC is not required for routing to function but is strongly recommended to prevent spoofing and improve deliverability.",
    "Catch-all rules act as a fallback for emails that do not match any forwarding rule — disabling it causes unmatched emails to be silently dropped.",
    "End-to-end email delivery cannot be verified via API — this tool confirms configuration existence and DNS correctness only, not actual message delivery.",
  ];
  if (!summary.routing_enabled) {
    hints.push(
      `Email routing is currently DISABLED for this zone. No emails will be forwarded until routing is enabled via POST /zones/${summary.zone_name}/email/routing/enable.`,
    );
  }
  if (summary.dns_conflicts_count > 0) {
    hints.push(
      `${summary.dns_conflicts_count} DNS record(s) are missing or conflicting with email routing requirements. Emails may fail to deliver until these records are corrected.`,
    );
  }
  if (summary.unverified_destinations > 0) {
    hints.push(
      `${summary.unverified_destinations} destination address(es) are unverified. Cloudflare will not forward emails to unverified addresses — resend the confirmation email from the Email Routing dashboard.`,
    );
  }
  if (!summary.spf_present) {
    hints.push(
      "No SPF record found for this zone. Add a TXT record with value 'v=spf1 include:_spf.mx.cloudflare.net ~all' to authorize Cloudflare to send on behalf of this domain.",
    );
  }
  if (!summary.dmarc_present) {
    hints.push(
      `No DMARC record found at _dmarc.${zoneName}. Without DMARC, forwarded emails may be rejected by strict recipient mail servers implementing DMARC enforcement.`,
    );
  }
  if (!catchAllRule || !catchAllRule.enabled) {
    hints.push(
      "Catch-all rule is disabled or unavailable. Emails not matching any forwarding rule will be silently dropped — enable catch-all or ensure all expected addresses have explicit forwarding rules.",
    );
  }
  if (ruleValidation !== null && ruleValidation.some((r) => r.status === "MISSING")) {
    const missingCount = ruleValidation.filter((r) => r.status === "MISSING").length;
    hints.push(
      `${missingCount} expected forwarding rule(s) are not configured. Verify the source-to-destination address mappings in the Email Routing dashboard.`,
    );
  }
  return hints;
}
