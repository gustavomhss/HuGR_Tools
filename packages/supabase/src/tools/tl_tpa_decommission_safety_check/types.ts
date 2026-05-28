import type { TpaDecommissionSafetyCheckParams } from "./schema.js";

export type { TpaDecommissionSafetyCheckParams };

export interface ThirdPartyAuthRecord {
  id: string;
  name?: string;
  type?: string;
  enabled?: boolean;
  firebase_config?: {
    project_id: string;
    service_account_email: string;
  } | null;
  created_at?: string;
}

export type ThirdPartyAuthListRaw =
  | { data?: ThirdPartyAuthRecord[] }
  | ThirdPartyAuthRecord[];

export interface AuthSettingsExternal {
  email?: boolean;
  phone?: boolean;
  apple?: boolean;
  azure?: boolean;
  discord?: boolean;
  facebook?: boolean;
  github?: boolean;
  gitlab?: boolean;
  google?: boolean;
  twitter?: boolean;
  notion?: boolean;
  twitch?: boolean;
  spotify?: boolean;
  slack?: boolean;
  linkedin?: boolean;
  zoom?: boolean;
  [key: string]: boolean | undefined;
}

export interface AuthSettingsResponse {
  disable_signup: boolean | null;
  mailer_autoconfirm?: boolean;
  phone_autoconfirm?: boolean;
  sms_provider?: string;
  external: AuthSettingsExternal;
}

export interface TpaDetails {
  tpa_id: string;
  tpa_name: string;
  tpa_type: string;
  tpa_enabled: boolean;
  firebase_project_id: string | null;
  firebase_service_account: string | null;
  created_at: string | null;
}

export interface RemainingSummary {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
}

export interface TpaContext {
  total_count: number;
  remaining_count: number;
  is_last_integration: boolean;
  remaining_summaries: RemainingSummary[];
}

export interface AuthMethods {
  email_enabled: boolean;
  phone_enabled: boolean;
  disable_signup: boolean;
  enabled_providers: string[];
  has_alternative_methods: boolean | null;
  auth_settings_available: boolean;
}

export interface SafetyAssessment {
  verdict: string;
  safe_to_proceed: boolean;
  risk_factors: string[];
  blocking_factors_count: number;
  remaining_tpa_count: number;
  tpa_was_enabled: boolean;
  auth_settings_available: boolean;
}
