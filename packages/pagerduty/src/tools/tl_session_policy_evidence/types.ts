import type { SessionPolicyEvidenceParams } from "./schema.js";

export type { SessionPolicyEvidenceParams };

export interface SessionConfiguration {
  account_subdomain: string;
  created_at: string;
  updated_at: string;
  session_timeout_minutes: number;
  require_https: boolean;
  require_mfa: boolean;
  mobile_app_session_timeout: number;
}

export interface SessionConfigurationResponse {
  session_configuration: SessionConfiguration;
}

export interface EvidenceArtifact extends SessionConfiguration {
  captured_at: string;
  evidence_source: string;
  entity_type: string;
}
