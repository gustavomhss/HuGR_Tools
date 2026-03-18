import type { ProviderOutageDiagnosisParams } from "./schema.js";

export type { ProviderOutageDiagnosisParams };

// ─── API response types ──────────────────────────────────────────

export interface AiGateway {
  id: string;
  name: string;
  account_id: string;
  created_at: string;
  modified_at: string;
}

export interface GatewaysResponse {
  result: AiGateway[];
  success: boolean;
  errors: unknown[];
  result_info: { page: number; per_page: number; count: number; total_count: number };
}

export interface LogEntry {
  id: string;
  provider: string;
  model?: string;
  model_type?: string;
  success: boolean;
  cached?: boolean;
  status_code: number;
  created_at: string;
  duration: number;
  tokens_in: number;
  tokens_out: number;
  request_type?: string;
}

export interface LogsResponse {
  result: LogEntry[];
  success: boolean;
  errors: unknown[];
  result_info: { page: number; per_page: number; count: number; total_count: number };
}

export interface ModelConfig {
  provider: string;
  model: string;
  weight: number;
}

export interface RouteEntry {
  id: string;
  name: string;
  strategy: string;
  enabled: boolean;
  model_configs: ModelConfig[];
  created_at: string;
  modified_at: string;
}

export interface RoutesResponse {
  result: RouteEntry[];
  success: boolean;
  errors: unknown[];
}

export interface ProviderConfigEntry {
  id: string;
  name: string;
  provider: string;
  enabled: boolean;
  created_at: string;
  modified_at: string;
}

export interface ProviderConfigsResponse {
  result: ProviderConfigEntry[];
  success: boolean;
  errors: unknown[];
}

// ─── Transformation output types ─────────────────────────────────

export interface OutageGroup {
  provider: string;
  first_error_time: string;
  last_error_time: string;
  error_count: number;
  error_rate_pct: string;
  duration_minutes: number;
}

export interface RouteRow {
  name: string;
  strategy: string;
  enabled: string;
  model_count: string;
  providers_in_route: string;
  is_failover_candidate: string;
  _is_failover_candidate_bool: boolean;
}

export interface BackupProviderRow {
  provider: string;
  config_name: string;
  enabled: string;
}

export interface RecoveryVerdict {
  status: "RECOVERED" | "PARTIAL_RECOVERY" | "STILL_DEGRADED" | "NOT_CHECKED";
  reason?: string;
  pre_error_rate_pct?: string;
  recovery_error_rate_pct?: string;
}
