import type { JitAccessLifecycleParams } from "./schema.js";

export type { JitAccessLifecycleParams };

export interface JitGrant {
  user_id: string;
  enabled: boolean;
  project_ref?: string;
}

export interface JitConfig {
  enabled: boolean;
  project_ref?: string;
}

export interface RawAuthUser {
  id: string;
  email: string;
  role: string;
  created_at: string;
  last_sign_in_at?: string | null;
  confirmed_at?: string | null;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
}

export interface AuthUsersListResponse {
  users: RawAuthUser[];
  aud?: string;
}

export interface TargetUser {
  id: string;
  email: string;
  role: string;
  confirmed: boolean;
  last_sign_in_at: string | null;
}

export interface EnrichedGrant {
  user_id: string;
  enabled: boolean;
  project_ref?: string;
  _email: string;
  _classification: string;
}

export interface GrantSummary {
  grantCount: number;
  activeGrantCount: number;
  jitConfigEnabled: boolean | null;
  // grant mode
  targetUserVerified?: boolean;
  hasExistingGrant?: boolean;
  hasExistingActiveGrant?: boolean;
  // revoke mode
  revokeTargets?: EnrichedGrant[];
  inactiveGrants?: EnrichedGrant[];
}
