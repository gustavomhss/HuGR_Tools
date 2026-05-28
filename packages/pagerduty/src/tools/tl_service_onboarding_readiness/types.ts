import type { ServiceOnboardingReadinessParams } from "./schema.js";

export type { ServiceOnboardingReadinessParams };

export interface ServiceCustomFieldItem {
  id: string;
  display_name: string;
  data_type: string;
  field_type: string;
  default_value: string | null;
  required: boolean;
  description: string;
}

export interface EscalationPolicyItem {
  id: string;
  name: string;
  description: string;
  num_loops: number;
  teams: Array<{ id: string; name: string }>;
  escalation_rules: Array<{
    escalation_delay_in_minutes: number;
    targets: Array<{ id: string; type: string; name: string }>;
  }>;
}

export interface ServiceItem {
  id: string;
  name: string;
  status: string;
  description: string;
  escalation_policy?: { id: string; name: string };
  teams: Array<{ id: string; name: string }>;
  incident_urgency_rule: { type: string; urgency: string };
  alert_creation: string;
  acknowledgement_timeout: number | null;
  auto_resolve_timeout: number | null;
  created_at: string;
}

export interface AlertGroupingSettingItem {
  id: string;
  type: string;
  service: { id: string; type: string };
  config: {
    time_window: number | null;
    aggregate: string | null;
    fields: string[];
  };
}

export interface ServiceVerification {
  service_id: string;
  service_name: string;
  service_status: string;
  escalation_policy_id: string | null;
  escalation_policy_name: string | null;
  teams: Array<{ id: string; name: string }>;
  alert_grouping_configured: boolean;
  alert_grouping_type: string | null;
  alert_grouping_time_window: number | null;
}

export interface ReadinessCheck {
  label: string;
  status: "PASS" | "FAIL" | "PENDING";
  detail: string;
}
