import type { OidcProviderMigrationParams } from "./schema.js";

export type { OidcProviderMigrationParams };

export interface CustomOAuthProviderSummary {
  identifier: string;
  name: string;
  type: string;
  enabled: boolean;
  oidc_discovery_url?: string;
  created_at: string;
}

export interface CustomOAuthProviderDetail {
  identifier: string;
  name?: string;
  type: string;
  enabled: boolean;
  oidc_discovery_url?: string;
  client_id?: string;
  client_secret?: string;
  redirect_uris?: string[];
  scopes?: string[];
  created_at?: string;
  updated_at?: string;
}

export interface SsoProviderItem {
  id: string;
  type: string;
  enabled: boolean;
  domain: string;
  created_at: string;
  updated_at: string;
}

export interface SsoProviderDetail {
  id: string;
  type: string;
  enabled: boolean;
  domain: string;
  oidc?: {
    client_id?: string;
    issuer?: string;
    client_secret?: string;
    redirect_uris?: string[];
  };
  created_at: string;
  updated_at: string;
}

export interface OidcBlueprint {
  identifier: string;
  name: string;
  type: string;
  enabled: boolean;
  oidc_discovery_url: string | null;
  client_id: string | null;
  client_secret_masked: string | null;
  redirect_uris: string[];
  scopes: string[];
  created_at: string | null;
}

export interface ConflictingProvider {
  id: string;
  type: string;
  enabled: boolean;
  domain: string;
  created_at: string;
}

export interface ConflictAssessment {
  customer_domain: string;
  total_sso_providers: number;
  has_conflict: boolean;
  conflict_count: number;
  conflicting_providers: ConflictingProvider[];
  safe_to_create: boolean;
}

export interface Verification {
  provider_id: string;
  enabled: boolean;
  domain: string;
  domain_matches: boolean;
  oidc_issuer: string | null;
  oidc_client_id: string | null;
  oidc_issuer_matches: boolean;
  oidc_client_id_matches: boolean;
  redirect_uris_present: boolean;
  all_settings_match: boolean;
}
