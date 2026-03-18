import type { PoolTopologyAuditParams } from "./schema.js";

export type { PoolTopologyAuditParams };

// ─── Business / domain types ─────────────────────────────────────

export interface LoadBalancerConfig {
  id: string;
  name: string;
  enabled: boolean;
  description: string;
  steering_policy: string;
  default_pools: string[];
  fallback_pool: string;
  region_pools: Record<string, string[]>;
  pop_pools: Record<string, string[]>;
  proxied: boolean;
  ttl: number;
}

export interface PoolRole {
  pool_id: string;
  role: string;
}

export interface ZoneInfo {
  name: string;
  status: string;
  name_servers: string[];
  plan_name: string;
  zoneReady: boolean;
}

export interface NamingConflict {
  id: string;
  name: string;
}

export interface HealthCheckItem {
  id: string;
  name: string;
  type: string;
  address: string;
  enabled: boolean;
  status: string;
  interval: number;
  timeout: number;
  retries: number;
  description: string;
}

