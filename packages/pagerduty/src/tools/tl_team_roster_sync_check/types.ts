import type { TeamRosterSyncCheckParams } from "./schema.js";

export type { TeamRosterSyncCheckParams };

// ─── API Response Types ──────────────────────────────────────────

export interface TeamMembersApiResponse {
  members: Array<{
    user: { id: string; name: string; email: string; role: string };
    role: string;
  }>;
  response_metadata: { next_cursor: string | null };
}

export interface SchedulesApiResponse {
  schedules: Array<{
    id: string;
    name: string;
    time_zone: string;
    description: string;
    team: { id: string; name: string };
  }>;
}

export interface ScheduleDetailApiResponse {
  schedule: {
    id: string;
    name: string;
    time_zone: string;
    schedule_layers: Array<{
      id: string;
      name: string;
      start: string;
      users: Array<{ user: { id: string; name: string } }>;
      rendered_coverage_percentage: number;
    }>;
  };
}

// ─── Intermediate / Domain Types ─────────────────────────────────

export interface TeamMemberInfo {
  name: string;
  email: string;
  teamRole: string;
}

export interface ScheduleLayerUser {
  userId: string;
  userName: string;
  layerId: string;
  layerName: string;
  scheduleId: string;
  scheduleName: string;
}

export type GhostEntry = ScheduleLayerUser;

export interface UnscheduledMember {
  userId: string;
  name: string;
  email: string;
  teamRole: string;
}

export interface ScheduleListItem {
  scheduleId: string;
  scheduleName: string;
  timeZone: string;
}

export interface SortedMember {
  userId: string;
  name: string;
  email: string;
  teamRole: string;
}

export interface SyncSummary {
  teamId: string;
  totalMembers: number;
  totalSchedules: number;
  ghostCount: number;
  unscheduledCount: number;
  syncStatus: "IN_SYNC" | "DRIFT_DETECTED";
}
