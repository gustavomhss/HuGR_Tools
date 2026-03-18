import type { DnsIncidentTriageParams } from "./schema.js";

export type { DnsIncidentTriageParams };

// ─── Domain model types ───────────────────────────────────────────

export interface ZoneInfo {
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

export interface DnsRecordResult {
  id: string;
  name: string;
  type: string;
  content: string;
  ttl: number;
  proxied: boolean;
  modified_on: string;
}

export interface DnssecState {
  status: string;
  flags: number | null;
  algorithm: string | null;
  digest: string | null;
  ds: string | null;
  key_tag: number | null;
  modified_on: string | null;
}

export interface FirewallCluster {
  id: string;
  name: string;
  upstream_ips: string[];
  cloudflare_ips: string[];
  attack_mitigation: { enabled: boolean } | null;
  enabled: boolean;
  modified_on: string;
}

export interface SecondaryConfig {
  configured: boolean;
  peers: string[];
  auto_refresh_seconds: number | null;
  last_transferred_from: string | null;
  checked_time: string | null;
  modified_on: string | null;
}

export interface TriageReport {
  root_cause: string;
  resolution: string;
  zone_status: string;
  zone_paused: boolean;
  zone_type: string;
  name_servers: string[];
  dns_record_count: number;
  dnssec_status: string;
  dnssec_key_tag: number | null;
  firewall_cluster_count: number;
  firewall_interference_possible: boolean;
  secondary_dns_configured: boolean;
  secondary_last_transferred_from: string | null;
  component_states: {
    zone: ZoneInfo;
    records: DnsRecordResult[];
    dnssec: DnssecState;
    firewall: FirewallCluster[];
    secondary_dns: SecondaryConfig;
  };
}

