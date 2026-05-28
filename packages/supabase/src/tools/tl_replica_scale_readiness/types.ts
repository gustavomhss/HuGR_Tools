import type { ReplicaScaleReadinessParams } from "./schema.js";

export type { ReplicaScaleReadinessParams };

export interface ProjectResponse {
  ref: string;
  name: string;
  status: string;
  region: string;
  organization_id: string;
  created_at: string;
  db_version: string;
}

export interface PgbouncerConfigResponse {
  pool_mode: string;
  pool_size: number;
  max_client_conn: number;
  default_pool_size: number;
  pgbouncer_enabled: boolean;
}

export interface PostgresConfigResponse {
  effective_cache_size: number;
  max_connections: number;
  shared_buffers_bytes: number;
  work_mem: number;
}

export interface Prerequisite {
  id: string;
  label: string;
  status: "PASS" | "FAIL" | "WARNING";
  message: string;
}
