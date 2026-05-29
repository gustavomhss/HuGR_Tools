import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import { DnsIncidentTriageInput } from "./schema.js";
import type {
  DnsIncidentTriageParams,
  ZoneInfo,
  DnssecState,
  FirewallCluster,
  SecondaryConfig,
  TriageReport,
  DnsRecordResult,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── API response shapes ─────────────────────────────────────────

interface ZonesListResult {
  id: string;
  name: string;
  status: string;
  paused: boolean;
  type: string;
  name_servers: string[];
  original_name_servers: string[];
  modified_on: string;
}

interface ZoneDetailResult {
  id: string;
  name: string;
  status: string;
  paused: boolean;
  type: string;
  name_servers: string[];
  original_name_servers: string[];
  activated_on: string;
  modified_on: string;
}

interface DnssecResult {
  status: string;
  flags: number;
  algorithm: string;
  digest_type: string;
  digest: string;
  ds: string;
  key_tag: number;
  modified_on: string;
}

interface SecondaryDnsResult {
  id: string;
  zone_id: string;
  peers: string[];
  auto_refresh_seconds: number;
  last_transferred_from: string;
  checked_time: string;
  modified_on: string;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchZones(
  ctx: ToolContext<CloudflareClient>,
  domain: string,
): Promise<CloudflareResponse<ZonesListResult[]>> {
  return ctx.provider.get<ZonesListResult[]>("/zones", {
    name: domain,
    per_page: "5",
  });
}

async function fetchZoneDetails(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<ZoneDetailResult>> {
  return ctx.provider.get<ZoneDetailResult>(`/zones/${zoneId}`);
}

async function fetchDnsRecords(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<DnsRecordResult[]>> {
  return ctx.provider.get<DnsRecordResult[]>(`/zones/${zoneId}/dns_records`, {
    per_page: "100",
  });
}

async function fetchDnssec(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<DnssecResult>> {
  return ctx.provider.get<DnssecResult>(`/zones/${zoneId}/dnssec`);
}

async function fetchDnsFirewall(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<FirewallCluster[]>> {
  return ctx.provider.get<FirewallCluster[]>(
    `/accounts/${accountId}/dns_firewall`,
    { per_page: "50" },
  );
}

async function fetchSecondaryDns(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<SecondaryDnsResult | null>> {
  return ctx.provider.get<SecondaryDnsResult | null>(
    `/zones/${zoneId}/secondary_dns/incoming`,
  );
}

// ─── Extract helpers ──────────────────────────────────────────────

function extractZoneInfo(result: ZoneDetailResult): ZoneInfo {
  return {
    id: result.id,
    name: result.name,
    status: result.status,
    paused: result.paused,
    type: result.type,
    name_servers: result.name_servers,
    original_name_servers: result.original_name_servers,
    activated_on: result.activated_on,
    modified_on: result.modified_on,
  };
}

function filterAndSortRecords(
  records: DnsRecordResult[],
  recordTypes: string[],
): DnsRecordResult[] {
  const filtered =
    recordTypes.length === 0
      ? records
      : records.filter((r) =>
          recordTypes.some((t) => t.toLowerCase() === r.type.toLowerCase()),
        );
  return [...filtered].sort((a, b) => {
    const typeCmp = a.type.localeCompare(b.type);
    return typeCmp !== 0 ? typeCmp : a.name.localeCompare(b.name);
  });
}

function extractDnssecState(
  result: DnssecResult | null | undefined,
): DnssecState {
  if (!result) {
    return {
      status: "unavailable",
      flags: null,
      algorithm: null,
      digest: null,
      ds: null,
      key_tag: null,
      modified_on: null,
    };
  }
  return {
    status: result.status,
    flags: result.flags ?? null,
    algorithm: result.algorithm ?? null,
    digest: result.digest ?? null,
    ds: result.ds ?? null,
    key_tag: result.key_tag ?? null,
    modified_on: result.modified_on ?? null,
  };
}

function extractFirewallClusters(
  result: FirewallCluster[] | null | undefined,
): { clusters: FirewallCluster[]; interferencePossible: boolean } {
  if (!result || result.length === 0) {
    return { clusters: [], interferencePossible: false };
  }
  const clusters = result.filter(
    (c) => Array.isArray(c.upstream_ips) && c.upstream_ips.length > 0,
  );
  const interferencePossible =
    clusters.length > 0 &&
    clusters.some((c) => c.attack_mitigation?.enabled === true);
  return { clusters, interferencePossible };
}

function extractSecondaryConfig(
  result: SecondaryDnsResult | null | undefined,
): SecondaryConfig {
  if (!result) {
    return {
      configured: false,
      peers: [],
      auto_refresh_seconds: null,
      last_transferred_from: null,
      checked_time: null,
      modified_on: null,
    };
  }
  return {
    configured: true,
    peers: result.peers ?? [],
    auto_refresh_seconds: result.auto_refresh_seconds ?? null,
    last_transferred_from: result.last_transferred_from ?? null,
    checked_time: result.checked_time ?? null,
    modified_on: result.modified_on ?? null,
  };
}

// ─── Compute helpers ──────────────────────────────────────────────

function deriveRootCause(
  zoneDeactivated: boolean,
  dnsRecordCount: number,
  dnssecBroken: boolean,
  secondaryConfig: SecondaryConfig,
  interferencePossible: boolean,
  incidentType: string,
): { root_cause: string; resolution: string } {
  if (zoneDeactivated) {
    return {
      root_cause: "ZONE_DEACTIVATED",
      resolution:
        "Re-activate zone in Cloudflare dashboard or via PATCH /zones/{zone_id} setting paused=false",
    };
  }
  if (dnsRecordCount === 0) {
    return {
      root_cause: "MISSING_DNS_RECORDS",
      resolution:
        "Verify DNS records were not accidentally deleted; check audit logs and re-add missing records",
    };
  }
  if (dnssecBroken) {
    return {
      root_cause: "DNSSEC_CHAIN_BROKEN",
      resolution:
        "Check that DS record at registrar matches Cloudflare key_tag and digest; re-sync DNSSEC chain via zone settings",
    };
  }
  if (!secondaryConfig.configured && incidentType === "sync_failure") {
    return {
      root_cause: "SECONDARY_DNS_MISCONFIGURED",
      resolution:
        "Configure secondary DNS incoming settings with correct peers, ACLs, and TSIG keys",
    };
  }
  if (interferencePossible) {
    return {
      root_cause: "DNS_FIREWALL_INTERFERENCE",
      resolution:
        "Review DNS firewall cluster attack mitigation rules; temporarily disable to confirm if firewall is blocking legitimate queries",
    };
  }
  return {
    root_cause: "UNDETERMINED",
    resolution:
      "Escalate to DNS platform team with full triage context; check DNS query logs via LogpushJob (external dependency)",
  };
}

function buildTriageReport(
  root_cause: string,
  resolution: string,
  zoneInfo: ZoneInfo,
  dnsRecordCount: number,
  dnssecState: DnssecState,
  firewallClusters: FirewallCluster[],
  interferencePossible: boolean,
  secondaryConfig: SecondaryConfig,
  sortedRecords: DnsRecordResult[],
): TriageReport {
  return {
    root_cause,
    resolution,
    zone_status: zoneInfo.status,
    zone_paused: zoneInfo.paused,
    zone_type: zoneInfo.type,
    name_servers: zoneInfo.name_servers,
    dns_record_count: dnsRecordCount,
    dnssec_status: dnssecState.status,
    dnssec_key_tag: dnssecState.key_tag,
    firewall_cluster_count: firewallClusters.length,
    firewall_interference_possible: interferencePossible,
    secondary_dns_configured: secondaryConfig.configured,
    secondary_last_transferred_from: secondaryConfig.last_transferred_from,
    component_states: {
      zone: zoneInfo,
      records: sortedRecords,
      dnssec: dnssecState,
      firewall: firewallClusters,
      secondary_dns: secondaryConfig,
    },
  };
}

// ─── Output helpers ───────────────────────────────────────────────

function formatKvSection(title: string, pairs: Array<[string, string]>): string {
  const lines = pairs.map(([k, v]) => `${k}: ${v}`).join("\n");
  return `## ${title}\n${lines}`;
}

function buildOutputContent(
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

function buildHints(report: TriageReport, degraded: string[]): string[] {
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

// ─── Handler ──────────────────────────────────────────────────────

void DnsIncidentTriageInput;

export const dnsIncidentTriageHandler = async (
  params: DnsIncidentTriageParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {

  // Phase 1: parallel — zone lookup + firewall (no zone dependency)
  const [c1Result, c5Result] = await Promise.allSettled([
    fetchZones(ctx, params.domain),
    fetchDnsFirewall(ctx, params.account_id),
  ]);

  // t1: Extract zone_id (CRITICAL)
  const c1Response = c1Result.status === "fulfilled" ? c1Result.value : null;
  if (!c1Response?.result?.length) throw noDataError("Zone", `domain ${params.domain}`);
  const matchedZone = c1Response.result.find(
    (z) => z.name.toLowerCase() === params.domain.toLowerCase(),
  );
  if (!matchedZone) throw noDataError("Zone", `domain ${params.domain}`);
  const zoneId = matchedZone.id;

  // Phase 2: parallel — zone details, records, DNSSEC, secondary DNS
  const [c2Result, c3Result, c4Result, c6Result] = await Promise.allSettled([
    fetchZoneDetails(ctx, zoneId),
    fetchDnsRecords(ctx, zoneId),
    fetchDnssec(ctx, zoneId),
    fetchSecondaryDns(ctx, zoneId),
  ]);

  const degraded: string[] = [];

  // t2: Zone info (CRITICAL)
  const c2Response = c2Result.status === "fulfilled" ? c2Result.value : null;
  if (!c2Response?.result) throw noDataError("Zone", `domain ${params.domain}`);
  const zoneInfo = extractZoneInfo(c2Response.result);
  const zoneDeactivated = zoneInfo.status !== "active" || zoneInfo.paused === true;

  // t3: DNS records
  if (c3Result.status === "rejected") degraded.push("DnsRecords");
  const rawRecords = c3Result.status === "fulfilled" ? (c3Result.value?.result ?? []) : [];
  const sortedRecords = filterAndSortRecords(rawRecords, params.record_types ?? []);
  const dnsRecordCount = sortedRecords.length;

  // t4: DNSSEC state (ENRICHMENT)
  if (c4Result.status === "rejected") degraded.push("DnssecInfo");
  const dnssecState = extractDnssecState(
    c4Result.status === "fulfilled" ? c4Result.value?.result : null,
  );
  const dnssecBroken = dnssecState.status === "error";

  // t5: Firewall clusters (ENRICHMENT)
  if (c5Result.status === "rejected") degraded.push("DnsFirewall");
  const { clusters: firewallClusters, interferencePossible } = extractFirewallClusters(
    c5Result.status === "fulfilled" ? c5Result.value?.result : null,
  );

  // t6: Secondary DNS config (ENRICHMENT)
  if (c6Result.status === "rejected") degraded.push("SecondaryDns");
  const secondaryConfig = extractSecondaryConfig(
    c6Result.status === "fulfilled" ? c6Result.value?.result : null,
  );

  // t7: Root cause
  const { root_cause, resolution } = deriveRootCause(
    zoneDeactivated, dnsRecordCount, dnssecBroken,
    secondaryConfig, interferencePossible, params.incident_type,
  );

  // t8: Assemble triage report
  const report = buildTriageReport(
    root_cause, resolution, zoneInfo, dnsRecordCount,
    dnssecState, firewallClusters, interferencePossible, secondaryConfig, sortedRecords,
  );

  // Format output
  const budget = getTokenBudget("concise");
  const maxRecords = getMaxResults("concise");
  const shownRecords = sortedRecords.slice(0, maxRecords);
  const content = buildOutputContent(params, report, shownRecords, degraded);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, sortedRecords.length, shownRecords.length, 0,
  );

  const hints = buildHints(report, degraded);
  return { content: trimmed, hints, pagination };
};
