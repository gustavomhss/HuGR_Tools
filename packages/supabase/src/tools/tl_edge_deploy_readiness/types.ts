import type { EdgeDeployReadinessParams } from "./schema.js";

export type { EdgeDeployReadinessParams };

export interface EdgeFunctionItem {
  slug: string;
  name: string;
  status: string;
  version: number;
  verify_jwt: boolean;
  created_at: string;
}

export interface EdgeFunctionDetail extends EdgeFunctionItem {
  entrypoint_path: string;
  import_map_path: string | null;
}

export interface SecretItem {
  name: string;
}

export interface FunctionReadiness {
  slug: string;
  name: string;
  status: string;
  status_ok: boolean;
  version: number;
  version_ok: boolean;
  verify_jwt: boolean;
  ready: boolean;
  created_at: string;
}

export interface DeployVerdict {
  mode: string;
  total_functions: number;
  ready_count: number;
  not_ready_count: number;
  all_ready: boolean;
  secret_count: number;
  verdict: string;
}
