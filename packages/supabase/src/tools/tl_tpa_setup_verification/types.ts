import type { TpaSetupVerificationParams } from "./schema.js";

export type { TpaSetupVerificationParams };

// ─── API Response Types ──────────────────────────────────────────

export interface ThirdPartyAuthEntry {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  firebase_config?: {
    project_id: string;
    service_account_email: string;
  };
  created_at: string;
}

export interface CustomOAuthProviderEntry {
  identifier: string;
  name: string;
  type: string;
  discovery_url: string;
  client_id: string;
  enabled: boolean;
  created_at: string;
}

export interface AuthConfigResponse {
  jwt_exp: number;
  site_url?: string;
  additional_redirect_urls?: string[];
  external_email_enabled?: boolean;
  external_phone_enabled?: boolean;
  external_google_enabled?: boolean;
  external_github_enabled?: boolean;
  security_captcha_enabled?: boolean;
  [key: string]: unknown;
}

export interface ThirdPartyAuthDetail {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  firebase_config?: {
    project_id: string;
    service_account_email: string;
    service_account_key?: string;
    audience?: string;
    issuer?: string;
  };
  created_at: string;
  updated_at?: string;
}

export interface CustomOAuthProviderDetail {
  identifier: string;
  name: string;
  type: string;
  discovery_url: string;
  client_id: string;
  client_secret_set: boolean;
  metadata_url?: string;
  enabled: boolean;
  created_at: string;
  updated_at?: string;
}

export interface AuditLogEntry {
  id: string;
  actor_id: string;
  actor_name: string;
  action: string;
  ip_address: string;
  created_at: string;
  traits: Record<string, unknown>;
}

// ─── Transformation Output Types ────────────────────────────────

export interface ConflictingProvider {
  id_or_identifier: string;
  name: string;
  type: string;
  created_at: string;
}

export interface ConflictResult {
  items: ConflictingProvider[];
  count: number;
}

export interface ConfigCompatibility {
  jwt_exp: number;
  site_url: string;
  additional_redirect_urls: string[];
  firebase_compatible?: boolean;
  oidc_compatible?: boolean;
  enabled_external_providers?: string[];
}

export interface CredentialVerification {
  status: "SKIPPED" | "VERIFIED" | "NOT_FOUND";
  reason?: string;
  fields?: Record<string, string | boolean | null>;
  credential_complete: boolean | null;
}

export interface AuthEvents {
  count: number;
  events: AuditLogEntry[];
  audit_check_status: "NO_EVENTS" | "EVENTS_FOUND" | "NO_MATCHING_EVENTS";
}

export interface VerificationReport {
  verdict: "READY" | "NOT_READY";
  provider_type: string;
  provider_name: string | null;
  checks: {
    conflict: {
      passed: boolean;
      conflicting_count: number;
      conflicting_providers: ConflictingProvider[];
    };
    config: {
      passed: boolean;
      details: ConfigCompatibility;
    };
    credentials: {
      passed: boolean;
      details: CredentialVerification;
    };
    audit: {
      passed: boolean;
      event_count: number;
      audit_check_status: string;
    };
  };
}
