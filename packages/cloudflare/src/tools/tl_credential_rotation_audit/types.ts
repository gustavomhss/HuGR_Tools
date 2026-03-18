import type { CredentialRotationAuditParams } from "./schema.js";

export type { CredentialRotationAuditParams };

// ─── API response item shapes ────────────────────────────────────

export interface BuildTokenApiItem {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface SecretsStoreApiItem {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
}

export interface PagesProjectApiItem {
  id: string;
  name: string;
  build_config?: {
    build_command?: string;
    destination_dir?: string;
    root_dir?: string;
    web_analytics_tag?: string;
  };
  source?: {
    type?: string;
    config?: {
      owner?: string;
      repo_name?: string;
      production_branch?: string;
    };
  };
  created_on?: string;
  latest_deployment?: {
    id?: string;
    url?: string;
    stage?: {
      name?: string;
      status?: string;
    };
  };
}

// ─── API response envelope shapes ────────────────────────────────

export interface BuildTokensResponse {
  result: BuildTokenApiItem[] | null;
  success: boolean;
}

export interface SecretsStoresResponse {
  result: SecretsStoreApiItem[] | null;
  success: boolean;
}

export interface PagesProjectsResponse {
  result: PagesProjectApiItem[] | null;
  success: boolean;
}

// ─── Transformation output types ─────────────────────────────────

export interface BuildTokenReference {
  id: string;
  name: string;
  created_at: string;
  updated_at: string;
  reference_type: string;
}

export interface SecretStoreReference {
  store_id: string;
  store_name: string;
  created_at: string;
  reference_type: string;
}

export interface PagesProjectReference {
  project_name: string;
  project_id: string;
  build_command: string | null;
  source_repo: string | null;
  production_branch: string | null;
  latest_deployment_status: string;
  reference_type: string;
}

export interface DependencyGraph {
  credential_name: string;
  total_references: number;
  build_token_count: number;
  secret_store_count: number;
  pages_project_count: number;
  build_token_references: BuildTokenReference[];
  secret_store_references: SecretStoreReference[];
  pages_project_references: PagesProjectReference[];
  scan_timestamp: string;
}

