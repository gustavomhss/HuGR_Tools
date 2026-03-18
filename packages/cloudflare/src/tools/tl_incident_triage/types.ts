import type { IncidentTriageParams } from "./schema.js";

export type { IncidentTriageParams };

// ─── API response shapes ─────────────────────────────────────────

export interface ZoneResult {
  id: string;
  name: string;
  status: string;
  account: { id: string; name: string };
  type: string;
}

export interface LoadBalancerResult {
  id: string;
  name: string;
  enabled: boolean;
  fallback_pool: string;
  default_pools: string[];
  proxied: boolean;
  ttl: number;
  steering_policy: string;
}

export interface OriginItem {
  name: string;
  address: string;
  enabled: boolean;
  weight: number;
  healthy: boolean;
}

export interface PoolResult {
  id: string;
  name: string;
  enabled: boolean;
  healthy: boolean;
  origins: OriginItem[];
  monitor: string;
  notification_email?: string;
}

export interface HealthCheckResult {
  id: string;
  name: string;
  address: string;
  type: string;
  enabled: boolean;
  status: string;
  failure_reason: string;
}

export interface WaitingRoomResult {
  id: string;
  name: string;
  host: string;
  path: string;
  enabled: boolean;
  queueing_method: string;
  new_users_per_minute: number;
  total_active_users: number;
}

// ─── Derived / computed shapes ───────────────────────────────────

export interface ZoneInfo {
  id: string;
  name: string;
  status: string;
  account_id: string;
  account_name: string;
}

export interface UnhealthyOrigin {
  name: string;
  address: string;
}

export interface PoolDetail {
  id: string;
  name: string;
  enabled: boolean;
  healthy: boolean | null;
  unhealthy_origins: UnhealthyOrigin[];
  total_origins: number;
  monitor_id: string;
}

export interface LbWithPools {
  id: string;
  name: string;
  enabled: boolean;
  fallback_pool: string;
  default_pools: string[];
  proxied: boolean;
  ttl: number;
  steering_policy: string;
  pools: PoolDetail[];
  fallback_pool_detail: PoolDetail | null;
}

export interface HealthCheckDetail {
  id: string;
  name: string;
  address: string;
  type: string;
  enabled: boolean;
  status: string;
  failure_reason: string | null;
}

export interface WaitingRoomDetail {
  id: string;
  name: string;
  host: string;
  path: string;
  enabled: boolean;
  queueing_method: string;
  new_users_per_minute: number;
  total_active_users: number;
}

export interface BlastRadius {
  affected_lb_count: number;
  unhealthy_pool_count: number;
  failing_healthcheck_count: number;
  active_waiting_rooms: number;
  unhealthy_pool_names: string[];
}

