import type { DlpViolationTriageParams } from "./schema.js";

export type { DlpViolationTriageParams };

// ─── API response shapes ─────────────────────────────────────────

export interface PayloadLogConfig {
  enabled: boolean;
  public_key: string;
}

export interface ProfileEntryPattern {
  regex: string;
  validation: string;
}

export interface ProfileEntry {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  pattern: ProfileEntryPattern;
}

export interface ProfileDetail {
  id: string;
  name: string;
  type: string;
  description: string;
  entries: ProfileEntry[];
}

// ─── Transformation output types ─────────────────────────────────

export interface ProfileFpAnalysisResult {
  profile_id: string;
  profile_name: string;
  profile_type: string;
  total_entries: number;
  predefined_entries: number;
  validated_entries: number;
  fp_score: number;
  fp_likelihood_label: string;
}

export interface SourceDeviceItem {
  id: string;
  name: string;
  user_email: string;
  user_name: string;
  device_type: string;
  os_version: string;
  last_seen: string;
  enrolled_at: string;
  serial_number: string;
  ip: string;
}

export interface GatewayRuleItem {
  id: string;
  name: string;
  action: string;
  enabled: boolean;
  precedence: number;
  traffic: string;
  filters: string[];
}

export interface TriageVerdictResult {
  verdict: string;
  fp_likelihood_label: string;
  fp_score: number;
  evidence_notes: string[];
  recommended_action: string;
  payload_logging_enabled: boolean;
  source_device_count: number;
  active_dlp_rule_count: number;
}

