import type { AuthConfigDriftCheckParams } from "./schema.js";

export type { AuthConfigDriftCheckParams };

export interface HealthResponse {
  version: string | null;
  name: string | null;
  description: string | null;
}

export interface AuthConfigResponse {
  site_url: string;
  jwt_expiry: number;
  enable_email_signup: boolean;
  enable_phone_signup: boolean;
  mfa_totp_enabled: boolean;
  password_min_length: number;
  security_captcha_enabled: boolean;
  security_update_password_require_reauthentication: boolean;
  external_google_enabled: boolean;
  external_github_enabled: boolean;
  external_gitlab_enabled: boolean;
  external_azure_enabled: boolean;
  external_slack_enabled: boolean;
  external_twitter_enabled: boolean;
  external_discord_enabled: boolean;
  [key: string]: unknown;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  action: string;
  actor_id: string;
  actor_username: string;
  log_type: string;
  traits: Record<string, unknown>;
  payload: Record<string, unknown>;
  category?: string;
}

export interface AuditLogResponse {
  audit_log?: AuditLogEntry[];
}

export interface HealthStatus {
  is_healthy: boolean;
  version: string;
  service_name: string;
  description: string | null;
}

export interface ConfigSnapshot {
  site_url: string | null;
  jwt_expiry: number | null;
  enable_email_signup: boolean | null;
  enable_phone_signup: boolean | null;
  mfa_totp_enabled: boolean | null;
  password_min_length: number | null;
  security_captcha_enabled: boolean | null;
  require_reauthentication_for_password_update: boolean | null;
  enabled_providers: string[];
}

export interface DriftSummary {
  health_verdict: string;
  overall_verdict: string;
  event_anomaly_detected: boolean;
  config_change_count: number;
  auth_failure_count: number;
  total_events_in_window: number;
  service_version: string;
}
