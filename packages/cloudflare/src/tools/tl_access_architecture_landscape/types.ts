import type { AccessArchitectureLandscapeParams } from "./schema.js";

export type { AccessArchitectureLandscapeParams };

// ─── Raw API response types ───────────────────────────────────────

export interface AccessApplicationRaw {
  id: string;
  name: string;
  domain: string;
  type: string;
  session_duration: string;
  allowed_idps: string[] | null;
  auto_redirect_to_identity?: boolean;
  enable_binding_cookie?: boolean;
  zone_id: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface PolicyRuleRaw {
  [key: string]: unknown;
}

export interface AccessPolicyRaw {
  id: string;
  name: string;
  decision: string;
  include: PolicyRuleRaw[];
  exclude: PolicyRuleRaw[];
  require: PolicyRuleRaw[];
  created_at?: string;
  updated_at?: string;
}

export interface AccessIdentityProviderRaw {
  id: string;
  name: string;
  type: string;
  config?: Record<string, string | undefined>;
  scim_config?: { enabled: boolean; remote_uri?: string };
  created_at?: string;
  updated_at?: string;
}

export interface SsoConnectorRaw {
  id: string;
  name: string;
  type: string;
  state: string;
  scim_enabled?: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface AccessOrganizationRaw {
  name: string;
  auth_domain: string;
  is_ui_read_only?: boolean;
  user_seat_expiration_inactive_time?: string;
  warp_auth_session_duration?: string;
}

export interface ZoneRaw {
  id: string;
  name: string;
  status: string;
  account?: { id: string; name: string };
}

// ─── Transformed / enriched types ────────────────────────────────

export interface EnrichedApp extends AccessApplicationRaw {
  zone_name: string | null;
}

export interface PolicyWithDuplicates extends AccessPolicyRaw {
  duplicate_group_ids: string[];
  is_duplicate_candidate: boolean;
}

export interface IdpWithCount extends AccessIdentityProviderRaw {
  app_count: number;
  scim_enabled: boolean;
}

export interface SummaryCounts {
  total_apps: number;
  total_policies: number;
  duplicate_policy_count: number;
  total_idps: number;
  idps_with_zero_apps: number;
  total_sso_connectors: number;
  org_name: string;
  auth_domain: string;
}

