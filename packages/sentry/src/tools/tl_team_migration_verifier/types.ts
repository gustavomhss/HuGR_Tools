import type { TeamMigrationVerifierParams } from "./schema.js";

export type { TeamMigrationVerifierParams };

// ─── API response shapes ──────────────────────────────────────────

export interface TeamDetail {
  id: string;
  slug: string;
  name: string;
  isMember?: boolean;
  dateCreated?: string;
  memberCount: number;
}

export interface TeamRecord {
  id: string;
  slug: string;
  name: string;
  memberCount: number;
  dateCreated: string;
}

export interface TeamMemberRecord {
  id: string;
  email: string;
  role: string;
  pending: boolean;
  teamRole?: string;
}

// Used for c5 response: includes optional _404Absent flag for 404 fallback
export interface TeamDetailPostMigration {
  id: string;
  slug: string;
  name: string;
  memberCount: number;
  _404Absent?: boolean;
}

// ─── Transformation intermediate types ───────────────────────────

export interface SourceTeamBaseline {
  id: string;
  slug: string;
  name: string;
  memberCount: number;
  dateCreated: string;
}

export interface ConflictCheckEntry {
  planned_slug: string;
  conflict: boolean;
  conflicting_team_name: string | null;
  conflicting_team_id: string | null;
}

export interface UnmappedMemberEntry {
  email: string;
  id: string;
  role: string | null;
}

export interface MemberMappingValidation {
  total_source_count: number;
  mapped_count: number | null;
  unmapped_members: UnmappedMemberEntry[];
  all_mapped: boolean | null;
  mapping_provided: boolean;
}

export interface NewTeamEntry {
  slug: string;
  found: boolean;
  name: string | null;
  memberCount: number;
}

export interface PostMigrationRosterResult {
  new_teams: NewTeamEntry[];
  combined_count: number;
  source_baseline_count: number;
  count_matches: boolean;
}

export interface DecommissionStatus {
  status: string;
  memberCount: number;
  decommissioned: boolean;
}

export interface SourceMemberEntry {
  id: string;
  email: string;
  role: string | null;
  pending: boolean;
}

export interface MigrationRecord {
  source_team: SourceTeamBaseline;
  preflight: {
    conflict_check: ConflictCheckEntry[];
    conflicts_found: number;
    conflicts_clear: boolean;
    member_mapping: MemberMappingValidation;
  };
  source_members: SourceMemberEntry[];
  post_migration: {
    new_teams: NewTeamEntry[];
    combined_count: number;
    source_baseline_count: number;
    count_matches: boolean;
    decommission: DecommissionStatus | null;
  } | null;
}
