import type { UserMfaProfileParams } from "./schema.js";

export type { UserMfaProfileParams };

export interface AuthUserBase {
  id: string;
  email: string;
  role: string;
  created_at: string;
  last_sign_in_at: string | null;
  confirmed_at: string | null;
}

export interface AuthUserDetail extends AuthUserBase {
  app_metadata: Record<string, unknown>;
  user_metadata: Record<string, unknown>;
  banned_until: string | null;
}

export interface AuthUsersResponse {
  users: AuthUserBase[];
  total: number;
  next_page?: number;
}

export interface MfaFactor {
  id: string;
  factor_type: string;
  status: string;
  friendly_name: string;
  created_at: string;
}

export interface UserWithFactors extends AuthUserBase {
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
  banned_until?: string | null;
  mfa_factors: MfaFactor[];
  mfa_enrolled: boolean;
  mfa_verified: boolean;
  factor_count: number;
  factor_types: string;
}

export interface AuditSummary {
  total_users: number;
  enrolled_count: number;
  unenrolled_count: number;
  enrollment_pct: number;
}
