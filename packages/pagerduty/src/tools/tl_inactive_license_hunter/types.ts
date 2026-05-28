import type { InactiveLicenseHunterParams } from "./schema.js";

export type { InactiveLicenseHunterParams };

// ─── API response shapes ─────────────────────────────────────────

export interface LicenseAllocation {
  license: {
    id: string;
    name: string;
    description?: string;
    valid_roles: string[];
    current_value: number;
    allocations_used: number;
  };
  user: {
    id: string;
    name: string;
    email: string;
    type: string;
    summary?: string;
  };
}

export interface LicenseAllocationsResponse {
  license_allocations: LicenseAllocation[];
}

export interface UserRecord {
  id: string;
  name: string;
  email: string;
  role: string;
  created_at: string;
  time_zone: string;
}

export interface UsersResponse {
  users: UserRecord[];
  more: boolean;
  total: number;
  offset: number;
  limit: number;
}

export interface UserSession {
  id: string;
  type: string;
  summary: string;
  created_at: string;
}

export interface UserSessionsResponse {
  user_sessions: UserSession[];
}

export interface OncallEntry {
  user: { id: string; name: string; summary: string };
  schedule: { id: string; name: string; summary: string };
  escalation_policy: { id: string; name: string };
  start: string;
  end: string;
}

export interface OncallsResponse {
  oncalls: OncallEntry[];
}

// ─── Transformation intermediates ────────────────────────────────

export interface LicenseHolder {
  user_id: string;
  user_name: string;
  user_email: string;
  license_name: string;
  license_id: string;
}

export interface EnrichedHolder extends LicenseHolder {
  role: string | null;
  created_at: string | null;
  time_zone: string | null;
}

export interface HolderWithActivity extends EnrichedHolder {
  last_login_at: string | null;
  has_recent_session: boolean;
}

export interface InactiveCandidate extends HolderWithActivity {
  inactivity_days: number;
}

export interface CandidateWithSchedule extends InactiveCandidate {
  rotation_conflict: boolean;
  conflicting_schedules: string[];
}

// ─── Report output ───────────────────────────────────────────────

export interface DeallocationSummary {
  total_allocated: number;
  inactive_count: number;
  safe_count: number;
  conflict_count: number;
}

export interface DeallocationReport {
  summary: DeallocationSummary;
  safe_to_deallocate: CandidateWithSchedule[];
  rotation_conflict_flagged: CandidateWithSchedule[];
}
