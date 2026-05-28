import type { JwtRotationScopeParams } from "./schema.js";

export type { JwtRotationScopeParams };

export interface PostgRESTConfigResponse {
  db_schema: string;
  db_extra_search_path: string;
  max_rows: number;
  db_pool: number;
  jwt_secret: string;
  jwt_signing_key_id: string | null;
  db_anon_role: string;
}

export interface EdgeFunctionResponse {
  slug: string;
  name: string;
  status: string;
  version: number;
  verify_jwt: boolean;
  created_at: string;
}

export interface SecretResponse {
  name: string;
  value: string;
}
