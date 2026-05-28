import type { ConnectionPoolDiagnosticsParams } from "./schema.js";

export type { ConnectionPoolDiagnosticsParams };

export interface ProjectInfo {
  ref: string;
  name: string;
  status: string;
  region: string;
  organization_id: string;
  created_at: string;
  db_version: string;
}

export interface PgBouncerConfig {
  pool_mode: string;
  default_pool_size: number | null;
  max_client_conn: number | null;
  server_idle_timeout: number | null;
  pgbouncer_enabled: boolean;
}

export interface PoolerConfig {
  pool_mode: string;
  default_pool_size: number;
  max_client_conn: number;
  ignore_startup_parameters: string;
}

export interface RootCauseClassification {
  label: string;
  recommendation: string;
}
