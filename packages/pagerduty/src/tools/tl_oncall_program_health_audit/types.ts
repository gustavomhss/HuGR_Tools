import type { OncallProgramHealthAuditParams } from "./schema.js";

export type { OncallProgramHealthAuditParams };

// ─── API response shapes ─────────────────────────────────────────

export interface Team {
  id: string;
  name: string;
  description: string;
}

export interface Target {
  id: string;
  type: string;
  summary: string;
}

export interface EscalationRule {
  id: string;
  escalation_delay_in_minutes: number;
  targets: Target[];
}

export interface TeamRef {
  id: string;
  summary: string;
}

export interface ServiceRef {
  id: string;
  summary: string;
}

export interface EscalationPolicyData {
  id: string;
  name: string;
  description: string;
  num_loops: number;
  escalation_rules: EscalationRule[];
  teams: TeamRef[];
  services: ServiceRef[];
}

export interface UserRef {
  id: string;
  summary: string;
}

export interface ScheduleLayer {
  id: string;
  name: string;
  start: string;
  rotation_turn_length_seconds: number;
  users: UserRef[];
}

export interface Schedule {
  id: string;
  name: string;
  time_zone: string;
  description: string;
  teams: TeamRef[];
  schedule_layers: ScheduleLayer[];
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: string;
  time_zone: string;
}

// ─── Computed result shapes ──────────────────────────────────────

export interface ComplianceResult {
  policy_id: string;
  policy_name: string;
  compliance_status: string;
  non_compliant_reason: string | null;
  owning_team_name: string;
  escalation_rules_count: number;
  services_count: number;
}

export interface ComplianceSummary {
  total_policies: number;
  compliant_count: number;
  non_compliant_count: number;
  unowned_count: number;
  compliance_rate_pct: number;
}

export interface ScheduleShift {
  schedule_id: string;
  schedule_name: string;
  shift_hours: number;
}

export interface BurdenEntry {
  user_id: string;
  user_name: string;
  user_email: string;
  total_shift_hours: number;
  schedule_count: number;
  schedules_list: ScheduleShift[];
}

export interface BurdenSummary {
  total_engineers: number;
  mean_shift_hours: number;
  median_shift_hours: number;
  overloaded_count: number;
  high_burden_engineers: string[];
}
