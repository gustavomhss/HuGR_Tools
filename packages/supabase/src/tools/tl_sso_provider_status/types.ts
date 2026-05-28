import type { SsoProviderStatusParams } from "./schema.js";

export type { SsoProviderStatusParams };

export interface SsoProviderItem {
  id: string;
  type: string;
  enabled: boolean;
  domain: string | string[];
  created_at: string;
  updated_at: string;
}

export interface SsoProviderDetail {
  id: string;
  type: string;
  enabled: boolean;
  domain: string | string[];
  saml?: {
    entity_id?: string;
    metadata_xml?: string | null;
    cert?: string | null;
    attribute_mapping?: Record<string, unknown>;
  };
  oidc?: {
    client_id?: string;
    issuer?: string;
    client_secret?: string;
  };
  created_at: string;
  updated_at: string;
  cert_present?: boolean;
  cert_truncated?: string | null;
}

export interface SamlMetadataResponse {
  xml: string;
}

export interface AuditLogEntry {
  id: string;
  actor_id: string;
  action: string;
  ip_address: string;
  created_at: string;
  level: string;
}

export interface AuditLogResponse {
  data: AuditLogEntry[];
}

export interface ConflictAnalysis {
  has_conflict: boolean;
  conflict_count: number;
  conflicting_providers: Array<{
    id: string;
    type: string;
    enabled: boolean;
    domain: string | string[];
  }>;
}

export interface TriageSummary {
  affected_provider_id: string | null;
  provider_found: boolean;
  provider_enabled: boolean | null;
  cert_present: boolean;
  cert_truncated: string | null;
  provider_type: string | null;
  audit_event_count: number;
  earliest_failure: string | null;
  latest_failure: string | null;
  domain_match_count: number;
}

export interface OnboardingSummary {
  total_existing_providers: number;
  has_conflict: boolean;
  conflict_count: number;
  provider_verified: boolean;
  provider_id: string | null;
  provider_enabled: boolean | null;
  provider_type: string | null;
  saml_metadata_available: boolean;
  saml_metadata_xml: string | null;
}
