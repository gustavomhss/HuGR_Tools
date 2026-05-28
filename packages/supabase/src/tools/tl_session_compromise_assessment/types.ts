import type { SessionCompromiseAssessmentParams } from "./schema.js";

export type { SessionCompromiseAssessmentParams };

export interface AuthUserSummary {
  id: string;
  email: string;
  role: string;
  created_at: string;
  last_sign_in_at: string | null;
  confirmed_at: string | null;
}

export interface AuthUserListResponse {
  users: AuthUserSummary[];
  aud: string;
  total: number;
}

export interface UserIdentity {
  id: string;
  user_id: string;
  provider: string;
  created_at: string;
  last_sign_in_at: string | null;
}

export interface AuthUserProfile {
  id: string;
  aud: string;
  role: string;
  email: string;
  email_confirmed_at: string | null;
  phone: string | null;
  confirmed_at: string | null;
  last_sign_in_at: string | null;
  created_at: string;
  updated_at: string;
  identities: UserIdentity[] | null;
  app_metadata: Record<string, unknown>;
  user_metadata: Record<string, unknown>;
}

export interface OAuthGrantRaw {
  provider: string;
  scopes: string[] | string;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
}

export interface OAuthGrantRow {
  provider: string;
  scopes: string;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
  isExpired: boolean;
  status: string;
}

export interface UserProfileExtracted {
  id: string;
  email: string;
  role: string;
  confirmed_at: string | null;
  email_confirmed_at: string | null;
  last_sign_in_at: string | null;
  created_at: string;
  updated_at: string;
  identities: UserIdentity[];
  app_metadata: Record<string, unknown>;
  user_metadata: Record<string, unknown>;
  daysSinceLastSignIn: number | null;
}
