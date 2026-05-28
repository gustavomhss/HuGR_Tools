import type { RotationSetupValidatorParams } from "./schema.js";

export type { RotationSetupValidatorParams };

// ─── API Response Shapes ─────────────────────────────────────────

export interface TeamsResponse {
  teams: TeamInfo[];
  more: boolean;
  limit: number;
  offset: number;
}

export interface TeamInfo {
  id: string;
  name: string;
  description: string;
  default_role: string;
  parent: { id: string } | null;
}

export interface UsersResponse {
  users: UserInfo[];
  more: boolean;
  limit: number;
  offset: number;
}

export interface UserInfo {
  id: string;
  name: string;
  email: string;
  role: string;
  time_zone: string;
}

export interface SchedulesResponse {
  schedules: ScheduleSummary[];
  more: boolean;
  limit: number;
  offset: number;
}

export interface ScheduleSummary {
  id: string;
  name: string;
  time_zone: string;
  description: string;
  team: { id: string; name: string };
}

export interface ScheduleDetailResponse {
  schedule: ScheduleDetail;
}

export interface ScheduleDetail {
  id: string;
  name: string;
  time_zone: string;
  description: string;
  schedule_layers: ScheduleLayer[];
  final_schedule: {
    rendered_schedule_entries: RenderedEntry[];
  };
  overrides_subschedule: {
    rendered_schedule_entries: RenderedEntry[];
  };
}

export interface ScheduleLayer {
  id: string;
  name: string;
  start: string;
  rotation_turn_length_seconds: number;
  users: Array<{ user: { id: string; name: string } }>;
}

export interface RenderedEntry {
  start: string;
  end: string;
  user: { id: string; name: string };
}

export interface OverridesResponse {
  overrides: OverrideEntry[];
}

export interface OverrideEntry {
  id: string;
  start: string;
  end: string;
  user: { id: string; name: string };
}

export interface EscalationPolicyResponse {
  escalation_policy: {
    id: string;
    name: string;
    num_loops: number;
    on_call_handoff_notifications: string;
    escalation_rules: Array<{
      escalation_delay_in_minutes: number;
      targets: Array<{ id: string; type: string; name: string }>;
    }>;
    teams: Array<{ id: string; name: string }>;
  };
}

// ─── Internal Computed Types ─────────────────────────────────────

export interface CoverageGap {
  gap_start: string;
  gap_end: string;
  gap_hours: number;
}

export interface OverrideConflict {
  override_a: { id: string; start: string; end: string; user_name: string };
  override_b: { id: string; start: string; end: string; user_name: string };
  overlap_start: string;
  overlap_end: string;
}

export interface EpWiring {
  ep_id: string;
  ep_name: string;
  schedule_id: string;
  schedule_name: string;
  referenced_in_ep: boolean;
  team_linked: boolean;
}

export interface RotationUser {
  id: string;
  name: string;
}
