import type { AlertGroupingDiagnosisParams } from "./schema.js";

export type { AlertGroupingDiagnosisParams };

// ─── c1 response ─────────────────────────────────────────────────

export interface ServiceSummary {
  id: string;
  name: string;
  status: string;
  escalation_policy: { id: string; name: string };
  teams: Array<{ id: string; name: string }>;
}

export interface ServiceListResponse {
  services: ServiceSummary[];
  total: number;
}

// ─── c2 response ─────────────────────────────────────────────────

export interface ServiceDetail {
  id: string;
  name: string;
  description: string;
  status: string;
  alert_creation: string;
  alert_grouping_parameters: {
    type: string;
    config: { time_window?: number; aggregate?: string; fields?: string[] };
  } | null;
  incident_urgency_rule: { type: string };
  escalation_policy: { id: string; name: string };
  teams: Array<{ id: string; name: string }>;
  created_at: string;
}

export interface ServiceDetailResponse {
  service: ServiceDetail;
}

// ─── c3 response ─────────────────────────────────────────────────

export interface AlertGroupingSettingRef {
  id: string;
  name: string;
  type: string;
  service: { id: string };
}

export interface AlertGroupingSettingsListResponse {
  alert_grouping_settings: AlertGroupingSettingRef[];
}

// ─── c4 response ─────────────────────────────────────────────────

export interface AlertGroupingSettingConfig {
  time_window: number | null;
  aggregate: string | null;
  fields: string[];
}

export interface AlertGroupingSettingDetail {
  id: string;
  name: string;
  type: string;
  config: AlertGroupingSettingConfig;
  service: { id: string; type: string };
}

export interface AlertGroupingSettingDetailResponse {
  alert_grouping_setting: AlertGroupingSettingDetail;
}

// ─── Merged diagnosis payload (t5) ───────────────────────────────

export interface DiagnosisServiceSlice {
  id: string;
  name: string;
  description: string;
  status: string;
  alert_creation: string;
  incident_urgency_rule_type: string;
  escalation_policy_name: string;
  team_names: string[];
  created_at: string;
}

export interface DiagnosisPayload {
  service: DiagnosisServiceSlice;
  grouping: AlertGroupingSettingDetail | null;
  has_grouping_setting: boolean;
}
