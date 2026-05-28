import type { JitAccessReviewParams } from "./schema.js";

export type { JitAccessReviewParams };

export interface DatabaseJitAccessGrant {
  user_id: string;
  enabled: boolean;
  project_ref: string;
  created_at: string;
}

export interface AuthUserData {
  id: string | null;
  email: string;
  role: string;
  created_at?: string;
  last_sign_in_at: string | null;
  confirmed_at?: string;
}

export interface EnrichedGrant {
  user_id: string;
  email: string;
  role: string;
  enabled: boolean;
  project_ref: string;
  created_at: string;
  last_sign_in_at: string | null;
}

export interface GrantSummary {
  totalGrants: number;
  enabledGrantCount: number;
  disabledGrantCount: number;
}
