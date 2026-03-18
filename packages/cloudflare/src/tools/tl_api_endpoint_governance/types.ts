import type { ApiEndpointGovernanceParams } from "./schema.js";

export type { ApiEndpointGovernanceParams };

// ─── Domain types ────────────────────────────────────────────────

export interface ZoneMeta {
  zone_id: string;
  zone_name: string;
  zone_status: string;
  plan_name: string;
}

export interface DiscoveredOperation {
  operation_id: string;
  method: string;
  host: string;
  endpoint: string;
  state: string;
  last_updated: string;
}

export interface RegisteredOperation {
  operation_id: string;
  method: string;
  host: string;
  endpoint: string;
  schema_active: boolean;
  schema_id: string | null;
}

export interface GovernanceSummary {
  total_discovered: number;
  total_registered: number;
  shadow_api_count: number;
  schema_covered_count: number;
  schema_coverage_pct: number;
}

export interface UserSchemaDetail {
  schema_id: string;
  name: string;
  kind: string;
  source: string;
  validation_enabled: boolean;
  created_at: string;
}

// ─── API response types ──────────────────────────────────────────

export interface ZoneApiResponse {
  result: {
    id: string;
    name: string;
    status: string;
    plan: { id: string; name: string };
  };
}

export interface DiscoveryApiResponse {
  result: Array<{
    operation_id: string;
    method: string;
    host: string;
    endpoint: string;
    state: string;
    last_updated: string;
    traffic_stats?: { requests_total: number; last_updated: string };
  }> | null;
  result_info?: { count: number; total_count: number };
}

export interface OperationsApiResponse {
  result: Array<{
    operation_id: string;
    method: string;
    host: string;
    endpoint: string;
    last_updated?: string;
    features?: {
      schema_info?: {
        schema_id?: string;
        active?: boolean;
      } | null;
    };
  }> | null;
  result_info?: { count: number; total_count: number };
}

export interface UserSchemaApiResponse {
  result: UserSchemaDetail | null;
}
