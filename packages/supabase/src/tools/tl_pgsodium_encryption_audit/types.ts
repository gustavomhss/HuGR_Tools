import type { PgsodiumEncryptionAuditParams } from "./schema.js";

export type { PgsodiumEncryptionAuditParams };

export interface PgsodiumConfigResponse {
  root_key: string | null | undefined;
}

export interface PostgRESTConfigResponse {
  db_schema: string | null | undefined;
  db_extra_search_path: string | null | undefined;
  max_rows: number | null | undefined;
  db_pool: number | null | undefined;
  jwt_secret: string | null | undefined;
  jwt_secret_is_base64: boolean | null | undefined;
  db_anon_role: string | null | undefined;
}

export interface AuditSnapshot {
  pgsodium: {
    root_key: string | null;
    active: boolean;
  };
  postgrest: {
    db_schema: string | null;
    db_extra_search_path: string | null;
    max_rows: number | null;
    db_pool: number | null;
    jwt_secret: string | null;
    jwt_secret_is_base64: boolean | null;
    db_anon_role: string | null;
    jwtConfigured: boolean;
  };
}
