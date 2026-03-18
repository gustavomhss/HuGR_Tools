import type { ZoneReadinessCheckParams } from "./schema.js";

export type { ZoneReadinessCheckParams };

// ─── API response shapes ──────────────────────────────────────────

export interface ZoneApiResult {
  id: string;
  name: string;
  status: string;
  paused: boolean;
  name_servers: string[];
  original_name_servers: string[];
  account: { id: string; name: string };
  plan: { name: string };
  created_on: string;
}

export interface DnsRecordApiResult {
  id: string;
  type: string;
  name: string;
  content: string;
  ttl: number;
  proxied: boolean;
}

// ─── Transformed data shapes ──────────────────────────────────────

export interface ZoneInfo {
  zone_id: string;
  domain: string;
  status: string;
  paused: boolean;
  name_servers: string[];
  original_name_servers: string[];
  account_name: string;
  plan_name: string;
  created_on: string;
}

export interface RequiredRecord {
  type: string;
  name: string;
}

export interface SatisfiedRecord {
  type: string;
  name: string;
  content: string;
  ttl: number;
}

export interface ChecklistResult {
  satisfied: SatisfiedRecord[];
  missing: RequiredRecord[];
}

export interface DnssecInfo {
  available: boolean;
  status: string;
  ds: string | null;
  algorithm: string | null;
  digest_type: string | null;
  public_key: string | null;
}

export interface SecondaryDnsInfo {
  configured: boolean;
  peers: string[];
  auto_refresh_seconds: number | null;
  last_transferred_from: string | null;
  checked_time: string | null;
}

export interface ReadinessChecks {
  zone_active: boolean;
  records_complete: boolean;
  dnssec_active: boolean;
  secondary_dns_configured: boolean;
}
