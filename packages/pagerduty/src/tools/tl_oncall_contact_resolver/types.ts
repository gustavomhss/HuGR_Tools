import type { OncallContactResolverParams } from "./schema.js";

export type { OncallContactResolverParams };

// ─── API response types ──────────────────────────────────────────

export interface EscalationPolicyItem {
  id: string;
  name: string;
  summary: string;
  teams: Array<{ id: string; name: string }>;
}

export interface EscalationPoliciesListResponse {
  escalation_policies: EscalationPolicyItem[];
  total: number;
  more: boolean;
}

export interface RuleTarget {
  id: string;
  type: string;
  summary: string;
}

export interface EscalationRule {
  id: string;
  escalation_delay_in_minutes: number;
  targets: RuleTarget[];
}

export interface EscalationPolicyFull extends EscalationPolicyItem {
  escalation_rules: EscalationRule[];
}

export interface EscalationPolicyDetailResponse {
  escalation_policy: EscalationPolicyFull;
}

export interface OncallEntry {
  escalation_policy: { id: string; name: string };
  escalation_level: number;
  schedule?: { id: string; name: string };
  user: { id: string; name: string; email: string };
  start: string;
  end: string;
}

export interface OncallsListResponse {
  oncalls: OncallEntry[];
}

export interface ContactMethod {
  id: string;
  type: string;
  label: string;
  address: string;
}

export interface UserDetail {
  id: string;
  name: string;
  email: string;
  time_zone: string;
  role: string;
  contact_methods: ContactMethod[];
}

export interface UserDetailResponse {
  user: UserDetail;
}

export interface ScheduleEntry {
  start: string;
  end: string;
  user: { id: string; name: string };
}

export interface ScheduleDetail {
  id: string;
  name: string;
  time_zone: string;
  final_schedule?: {
    rendered_schedule_entries: ScheduleEntry[];
  };
  schedule_layers: Array<{
    id: string;
    name: string;
    rotation_turn_length_seconds: number;
    users: Array<{ user: { id: string; name: string } }>;
  }>;
}

export interface ScheduleDetailResponse {
  schedule: ScheduleDetail;
}

// ─── Transformed intermediate types ─────────────────────────────

export interface PolicyRule {
  level: number;
  escalation_delay_in_minutes: number;
  schedule_targets: Array<{ id: string; name: string }>;
  user_targets: Array<{ id: string; name: string }>;
}

export interface OncallSlot {
  escalation_level: number;
  user_id: string;
  user_name: string;
  user_email: string;
  schedule_id: string | null;
  schedule_name: string;
  start: string;
  end: string;
}

export interface EnrichedOncall extends OncallSlot {
  time_zone: string;
  role: string;
  contact_phone: string | null;
}

export interface RotationChange {
  change_time: string;
  outgoing_user: { id: string; name: string };
  incoming_user: { id: string; name: string };
  schedule_name: string;
}
