import type {
  ZoneInfo,
  DnssecState,
  FirewallCluster,
  SecondaryConfig,
  TriageReport,
  DnsRecordResult,
} from "./types.js";
import type {
  ZoneDetailResult,
  DnssecResult,
  SecondaryDnsResult,
} from "./fetchers.js";

// ─── Extract helpers ──────────────────────────────────────────────

export function extractZoneInfo(result: ZoneDetailResult): ZoneInfo {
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

export function filterAndSortRecords(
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

export function extractDnssecState(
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

export function extractFirewallClusters(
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

export function extractSecondaryConfig(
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

export function deriveRootCause(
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

export function buildTriageReport(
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
