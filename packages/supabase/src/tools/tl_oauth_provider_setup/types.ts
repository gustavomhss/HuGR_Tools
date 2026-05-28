import type { OauthProviderSetupParams } from "./schema.js";

export type { OauthProviderSetupParams };

export interface AuthConfigResponse {
  [key: string]: unknown;
  site_url?: string;
  jwt_expiry?: number;
  mailer_autoconfirm?: boolean;
  sms_autoconfirm?: boolean;
}

export interface OAuthClientRecord {
  client_id: string;
  name: string;
  redirect_uris?: string[];
  created_at: string;
}

export interface ProviderEntry {
  provider: string;
  enabled: boolean;
}

export interface TargetProviderState {
  name: string;
  enabled: boolean | null;
  client_id_set: boolean;
  secret_set: boolean;
}

export interface PreProviderState {
  all_providers: ProviderEntry[];
  target_provider: TargetProviderState;
}

export interface PreClientInventory {
  clients: OAuthClientRecord[];
  total_count: number;
  potential_conflicts: OAuthClientRecord[];
  redirect_uri_examples: string[];
}

export interface RegressionCheck {
  available: boolean;
  inadvertent_disables: string[];
}

export interface PostProviderVerification {
  provider_name: string;
  enabled_confirmed: boolean;
  all_providers: ProviderEntry[];
  regression_check: RegressionCheck;
}

export interface FoundClientDetail {
  client_id: string;
  name: string;
  redirect_uris: string[];
  created_at: string;
}

export interface NewClientCheck {
  found: boolean;
  new_client: FoundClientDetail | null;
  redirect_uris_match: boolean | null;
}

export interface VerifyChecks {
  provider_enabled: { passed: boolean; provider: string };
  new_client_registered: { passed: boolean; client: FoundClientDetail | null };
  redirect_uris_correct: {
    passed: boolean;
    expected: string[] | null;
    actual: string[] | null;
  };
  no_regression: {
    passed: boolean;
    inadvertent_disables: string[];
    regression_check_available: boolean;
  };
}

export interface VerifyReport {
  phase: "verify";
  ref: string;
  provider_name: string;
  verdict: "VERIFIED" | "VERIFICATION_FAILED";
  checks: VerifyChecks;
  post_provider_state: PostProviderVerification;
}
