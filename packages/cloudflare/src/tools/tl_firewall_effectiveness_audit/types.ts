import type { FirewallEffectivenessAuditParams } from "./schema.js";

export type { FirewallEffectivenessAuditParams };

// ─── API response types ───────────────────────────────────────────

export interface DnsFirewallCluster {
  id: string;
  name: string;
  upstream_ips: string[];
  attack_mitigation: { enabled: boolean };
  minimum_ttl: number;
  maximum_ttl: number;
  negative_cache_ttl: number;
  ratelimit: number;
  retries: number;
}

export interface DnsFirewallConfig {
  id: string;
  name: string;
  nameservers: string[];
  upstream_ips: string[];
  attack_mitigation: {
    enabled: boolean;
    only_when_upstream_unhealthy: boolean;
  };
  minimum_ttl: number;
  maximum_ttl: number;
  negative_cache_ttl: number;
  ratelimit: number;
  retries: number;
  modified_on: string;
}

export interface AnalyticsTotals {
  queryCount: number;
  uncachedCount: number;
  staleCount: number;
  responseTime: number;
}

export interface AnalyticsQuery {
  dimensions: string[];
  metrics: string[];
  since?: string;
  until?: string;
}

export interface AnalyticsResult {
  rows: number;
  data: Array<{ dimensions: string[]; metrics: number[] }>;
  totals: AnalyticsTotals;
  query: AnalyticsQuery;
}

export interface ZoneRecord {
  id: string;
  name: string;
  status: string;
  account: { id: string; name: string };
  name_servers: string[];
}

// ─── Computed / display types ─────────────────────────────────────

export interface AnalyticsData {
  queryCount: number;
  uncachedCount: number;
  staleCount: number;
  avgResponseTimeMs: number;
  cacheHitRate: number | null;
  analyticsWindow: string | null;
}

