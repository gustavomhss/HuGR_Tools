import type { AuthComplianceSweepParams } from "./schema.js";

export type { AuthComplianceSweepParams };

export interface AuthConfigResponse {
  site_url: string;
  jwt_exp: number;
  mfa_max_enrolled_factors: number;
  external_email_enabled: boolean;
  external_phone_enabled: boolean;
  external_google_enabled: boolean;
  external_github_enabled: boolean;
  external_azure_enabled: boolean;
  mailer_secure_email_change_enabled: boolean;
  security_manual_linking_enabled: boolean;
  password_min_length: number;
  smtp_admin_email: string | null;
  disable_signup: boolean;
}

export interface AuthConfigSnapshot {
  site_url: string;
  jwt_exp: number;
  disable_signup: boolean;
  mfa_enforced: boolean;
  mfa_max_enrolled_factors: number;
  external_email_enabled: boolean;
  external_phone_enabled: boolean;
  external_google_enabled: boolean;
  external_github_enabled: boolean;
  external_azure_enabled: boolean;
  password_min_length: number;
  mailer_secure_email_change_enabled: boolean;
  security_manual_linking_enabled: boolean;
  smtp_admin_email: string | null;
}

export interface SigningKeyResponse {
  id: string;
  status: string;
  algorithm: string;
  created_at: string;
  project_ref: string;
}

export interface SigningKeyItem extends SigningKeyResponse {
  age_days: number;
  overdue: boolean;
}

export interface SigningKeyInventorySummary {
  total: number;
  active: number;
  legacy: number;
  overdueCount: number;
}

export interface SigningKeyInventory {
  items: SigningKeyItem[];
  summary: SigningKeyInventorySummary;
}

export interface OAuthClientResponse {
  client_id: string;
  name: string;
  redirect_uris: string[];
  created_at: string;
}

export interface OAuthClientItem {
  client_id: string;
  name: string;
  redirect_uris_display: string;
  created_at: string;
  potential_orphan: boolean;
}

export interface SsoProviderResponse {
  id: string;
  type: string;
  enabled: boolean;
  domain: string;
  created_at: string;
}

export type SsoRawResponse =
  | { providers?: SsoProviderResponse[] }
  | SsoProviderResponse[];

export interface AuditEventResponse {
  id: string;
  created_at: string;
  action: string;
  actor_id: string;
  actor_username: string;
  actor_via_sso: boolean;
  log_data: Record<string, unknown>;
}

export interface AuditLogSummary {
  action_groups: Array<{ action: string; count: number }>;
  date_range_actual: { earliest: string; latest: string } | null;
  total_events: number;
}
