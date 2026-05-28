import type { SchemaDeployGateParams } from "./schema.js";

export type { SchemaDeployGateParams };

export interface MigrationItem {
  version: string;
  name: string;
  status: string;
  applied_at: string | null;
  sql?: string;
}

export interface PoolerConfig {
  pool_mode: string;
  pool_size: number;
  max_client_conn: number;
  default_pool_size: number;
  server_idle_timeout: number;
}

export interface BlockerItem {
  version: string;
  name: string;
  status: string;
}

export interface WarningItem {
  reason: string;
  pool_mode: string;
}
