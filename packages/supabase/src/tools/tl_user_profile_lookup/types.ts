import type { UserProfileLookupParams } from "./schema.js";

export type { UserProfileLookupParams };

export interface AuthUserResponse {
  id: string;
  email: string | null;
  phone: string | null;
  role: string;
  created_at: string;
  last_sign_in_at: string | null;
  confirmed_at: string | null;
  email_confirmed_at: string | null;
  phone_confirmed_at: string | null;
  banned_until: string | null;
  app_metadata: Record<string, unknown>;
  user_metadata: Record<string, unknown>;
}

export interface UserProfile extends AuthUserResponse {
  account_status: string;
  days_since_last_sign_in: number | null;
}
