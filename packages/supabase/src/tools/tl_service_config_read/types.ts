import type { ServiceConfigReadParams } from "./schema.js";

export type { ServiceConfigReadParams };

export interface PostgRESTConfigResponse {
  db_schema: string | null;
  db_anon_role: string | null;
  db_extra_search_path: string | null;
  max_rows: number | null;
  db_pool: number | null;
  jwt_secret: string | null;
}

export interface RealtimeConfigResponse {
  enabled: boolean;
  max_concurrent_users: number | null;
  broadcast: { ack: boolean; self: boolean } | null;
  presence: { enabled: boolean } | null;
  postgres_changes: { enabled: boolean } | null;
  ip_version: string | null;
}
