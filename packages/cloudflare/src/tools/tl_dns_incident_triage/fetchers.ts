import type { ToolContext } from "@hugr/kernel/tool";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";
import type { FirewallCluster, DnsRecordResult } from "./types.js";

// ─── API response shapes ─────────────────────────────────────────

export interface ZonesListResult {
  id: string;
  name: string;
  status: string;
  paused: boolean;
  type: string;
  name_servers: string[];
  original_name_servers: string[];
  modified_on: string;
}

export interface ZoneDetailResult {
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

export interface DnssecResult {
  status: string;
  flags: number;
  algorithm: string;
  digest_type: string;
  digest: string;
  ds: string;
  key_tag: number;
  modified_on: string;
}

export interface SecondaryDnsResult {
  id: string;
  zone_id: string;
  peers: string[];
  auto_refresh_seconds: number;
  last_transferred_from: string;
  checked_time: string;
  modified_on: string;
}

// ─── Fetch helpers ────────────────────────────────────────────────

export async function fetchZones(
  ctx: ToolContext<CloudflareClient>,
  domain: string,
): Promise<CloudflareResponse<ZonesListResult[]>> {
  return ctx.provider.get<ZonesListResult[]>("/zones", {
    name: domain,
    per_page: "5",
  });
}

export async function fetchZoneDetails(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<ZoneDetailResult>> {
  return ctx.provider.get<ZoneDetailResult>(`/zones/${zoneId}`);
}

export async function fetchDnsRecords(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<DnsRecordResult[]>> {
  return ctx.provider.get<DnsRecordResult[]>(`/zones/${zoneId}/dns_records`, {
    per_page: "100",
  });
}

export async function fetchDnssec(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<DnssecResult>> {
  return ctx.provider.get<DnssecResult>(`/zones/${zoneId}/dnssec`);
}

export async function fetchDnsFirewall(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<FirewallCluster[]>> {
  return ctx.provider.get<FirewallCluster[]>(
    `/accounts/${accountId}/dns_firewall`,
    { per_page: "50" },
  );
}

export async function fetchSecondaryDns(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<SecondaryDnsResult | null>> {
  return ctx.provider.get<SecondaryDnsResult | null>(
    `/zones/${zoneId}/secondary_dns/incoming`,
  );
}
