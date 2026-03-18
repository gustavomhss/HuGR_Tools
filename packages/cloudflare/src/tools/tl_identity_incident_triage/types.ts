import type { IdentityIncidentTriageParams } from "./schema.js";

export type { IdentityIncidentTriageParams };

export interface ExpiringTokenRow {
  name: string;
  client_id: string;
  status: string;
  expires_at: string;
  last_seen_at: string;
}

export interface FailedAuthRow {
  user_email: string;
  app_domain: string;
  action: string;
  connection: string;
  created_at: string;
}

export interface BlastRadius {
  total_users: number;
  active_seat_users: number;
  gateway_seat_users: number;
}

export interface SsoHealth {
  total: number;
  enabled_count: number;
  disabled_count: number;
  disabled_names: string[];
}

export interface ScimHealth {
  total_idps: number;
  scim_enabled_count: number;
  scim_disabled_count: number;
  scim_enabled_idps: string[];
}

export interface IncidentDigest {
  sso_health: SsoHealth;
  scim_health: ScimHealth;
  expiring_tokens_count: number;
  failed_auth_count: number;
  blast_radius: BlastRadius;
  total_apps: number;
}
