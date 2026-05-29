import type {
  DnsIncidentTriageParams,
  TriageReport,
  DnsRecordResult,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";

// ─── Output helpers ───────────────────────────────────────────────

function formatKvSection(title: string, pairs: Array<[string, string]>): string {
  const lines = pairs.map(([k, v]) => `${k}: ${v}`).join("\n");
  return `## ${title}\n${lines}`;
}

export function buildOutputContent(
  params: DnsIncidentTriageParams,
  report: TriageReport,
  shownRecords: DnsRecordResult[],
  degraded: string[],
): string {
  const contextLine = `Triage for ${params.domain} | Root cause: ${report.root_cause} | ${report.dns_record_count} DNS records checked | Incident type: ${params.incident_type}`;

  const diagnosisSection = formatKvSection("Triage Diagnosis", [
    ["Root Cause", report.root_cause],
    ["Resolution", report.resolution],
    ["Incident Type", params.incident_type],
  ]);

  const zoneInfo = report.component_states.zone;
  const zoneSection = formatKvSection("Zone Status", [
    ["Domain", zoneInfo.name],
    ["Status", zoneInfo.status],
    ["Paused", String(zoneInfo.paused)],
    ["Type", zoneInfo.type],
    ["Name Servers", zoneInfo.name_servers.join(", ")],
    ["Activated On", zoneInfo.activated_on || "N/A"],
    ["Modified On", zoneInfo.modified_on],
  ]);

  const recordRows: Record<string, string>[] = shownRecords.map((r) => ({
    "Name": r.name,
    "Type": r.type,
    "Content": r.content,
    "TTL": String(r.ttl),
    "Proxied": String(r.proxied),
  }));
  const recordCsv = formatCSV(
    ["Name", "Type", "Content", "TTL", "Proxied"],
    recordRows,
  );
  const recordsSection = `## DNS Records\n${recordRows.length > 0 ? recordCsv : "(no records)"}`;

  const dnssec = report.component_states.dnssec;
  const dnssecSection = formatKvSection("DNSSEC Status", [
    ["Status", dnssec.status],
    ["Algorithm", dnssec.algorithm ?? "N/A"],
    ["Key Tag", dnssec.key_tag !== null ? String(dnssec.key_tag) : "N/A"],
    ["DS Record", dnssec.ds ?? "N/A"],
    ["Modified On", dnssec.modified_on ?? "N/A"],
  ]);

  const firewallClusters = report.component_states.firewall;
  const firewallRows: Record<string, string>[] = firewallClusters.map((c) => ({
    "Cluster Name": c.name,
    "ID": c.id,
    "Upstream IPs": c.upstream_ips.join(", "),
    "Attack Mitigation": c.attack_mitigation?.enabled ? "enabled" : "disabled",
  }));
  const firewallBody =
    firewallClusters.length > 0
      ? formatCSV(
          ["Cluster Name", "ID", "Upstream IPs", "Attack Mitigation"],
          firewallRows,
        )
      : degraded.includes("DnsFirewall")
        ? "(data unavailable)"
        : "(no clusters)";
  const firewallSection = `## DNS Firewall Clusters\n${firewallBody}`;

  const sec = report.component_states.secondary_dns;
  const secondarySection = formatKvSection("Secondary DNS Configuration", [
    ["Configured", String(sec.configured)],
    ["Peers", sec.peers.length > 0 ? sec.peers.join(", ") : "none"],
    ["Last Transferred From", sec.last_transferred_from ?? "N/A"],
    ["Checked Time", sec.checked_time ?? "N/A"],
    ["Modified On", sec.modified_on ?? "N/A"],
  ]);

  return [
    contextLine,
    "",
    diagnosisSection,
    "",
    zoneSection,
    "",
    recordsSection,
    "",
    dnssecSection,
    "",
    firewallSection,
    "",
    secondarySection,
  ].join("\n");
}

export function buildHints(report: TriageReport, degraded: string[]): string[] {
  const hints: string[] = [
    "Zone status values: active=operational, pending=DNS propagating, initializing=setting up, moved=nameservers changed, deleted=removed, deactivated=manually disabled",
    "DNSSEC status values: active=chain operational, pending=key rollover in progress, disabled=DNSSEC not enabled, error=chain broken at registrar or Cloudflare",
    "Incident type context influences root cause prioritization order but does not restrict data collection — all components are always checked",
    "DNS query logs for deeper failure pattern analysis require LogpushJob from the observability_analytics cluster (not available in this tool)",
  ];
  if (report.root_cause === "ZONE_DEACTIVATED") {
    hints.push(
      `Zone '${report.component_states.zone.name}' is deactivated or paused — re-activate via Cloudflare dashboard or PATCH /zones/${report.component_states.zone.id} with paused=false`,
    );
  }
  if (report.root_cause === "MISSING_DNS_RECORDS") {
    hints.push(
      "Zero matching DNS records found for the specified record types — verify the record set was not accidentally deleted or that a zone migration left records behind",
    );
  }
  if (report.root_cause === "DNSSEC_CHAIN_BROKEN") {
    hints.push(
      `DNSSEC chain is broken — verify DS record at registrar matches Cloudflare key_tag ${report.dnssec_key_tag} and algorithm ${report.component_states.dnssec.algorithm}`,
    );
  }
  if (report.root_cause === "DNS_FIREWALL_INTERFERENCE") {
    hints.push(
      `${report.firewall_cluster_count} DNS firewall cluster(s) detected with attack mitigation enabled — temporarily disable mitigation to confirm if it is blocking legitimate query resolution`,
    );
  }
  if (report.root_cause === "SECONDARY_DNS_MISCONFIGURED") {
    hints.push(
      `Secondary DNS incoming configuration is missing or incomplete — configure ACLs, TSIG keys, and peers under /zones/${report.component_states.zone.id}/secondary_dns/incoming`,
    );
  }
  if (report.root_cause === "UNDETERMINED") {
    hints.push(
      "Root cause could not be determined from available data — escalate with this triage report; DNS query logs via LogpushJob and alert notification history via Notification entity are external dependencies not checked by this tool",
    );
  }
  if (report.zone_type === "partial") {
    hints.push(
      "Zone is in partial setup mode (CNAME setup) — some DNS record checks may not reflect the full authoritative record set",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}
