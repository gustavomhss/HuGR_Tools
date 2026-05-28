import type { OauthChainInvestigationParams } from "./schema.js";

export type { OauthChainInvestigationParams };

export interface AuthUserIdentity {
  provider: string;
  identity_id: string;
  created_at: string;
}

export interface AuthUserResponse {
  id: string;
  email: string;
  role: string;
  created_at: string;
  last_sign_in_at: string | null;
  confirmed_at: string | null;
  banned_until: string | null;
  identities: AuthUserIdentity[];
}

export interface UserProfile {
  id: string;
  email: string;
  role: string;
  created_at: string;
  last_sign_in_at: string;
  confirmed_at: string;
  banned_until: string | null;
  identities: AuthUserIdentity[];
}

export interface OAuthGrantResponse {
  client_id: string;
  scope: string;
  created_at: string;
  updated_at: string;
  expires_in: number | null;
}

export interface OAuthClientResponse {
  client_id: string;
  name: string;
  redirect_uris: string[];
  created_at: string;
}

export interface OAuthAuthorizationResponse {
  authorization_id: string;
  client_id: string;
  scope: string;
  state: string;
  expires_at: string;
}

export interface AuthorizationDetail {
  authorization_id: string;
  scope: string;
  state: string;
  expires_at: string;
}

export interface FinalGrant {
  client_id: string;
  scope: string;
  created_at: string;
  updated_at: string;
  expires_in: number | null;
  client_name: string;
  client_redirect_uris: string[];
  is_orphaned: boolean;
  is_active: boolean;
  scope_risk: string;
  risk_level: string;
  authorization: AuthorizationDetail | null;
}

export interface ChainSummary {
  total_grants: number;
  active_grants: number;
  orphaned_grants: number;
  high_risk_grants: number;
  unique_clients: number;
  investigation_scope: string;
}
