import type { MemberTeamReadinessParams } from "./schema.js";

export type { MemberTeamReadinessParams };

export interface OrganizationResponse {
  id: string;
  slug: string;
  name: string;
  status: { id: string; name: string };
  features: string[];
  dateCreated: string;
}

export interface TeamRole {
  teamSlug?: string;
  slug?: string;
  role: string;
}

export interface MemberRecord {
  id: string;
  email: string;
  role: string;
  pending: boolean;
  dateCreated: string;
  teamRoles: TeamRole[];
  user?: { id: string; username: string; name: string };
}

export interface TeamResponse {
  id: string;
  slug: string;
  name: string;
  isMember: boolean;
  dateCreated: string;
  memberCount: number;
}

export interface TeamMemberRecord {
  id: string;
  email: string;
  role: string;
  pending: boolean;
  teamRole: string;
}

export interface MemberStatus {
  id: string;
  email: string;
  role: string;
  pending: boolean;
  dateCreated: string;
  teamRoles: TeamRole[];
}

export interface ReadinessVerdict {
  verdict: "GO" | "NO-GO";
  is_ready: boolean;
  blockers: string[];
}

export interface ReadinessReport {
  org_name: string;
  org_slug: string;
  member_email: string;
  member_id: string;
  member_role: string;
  member_pending: boolean;
  member_team_count: number;
  existing_team_slugs: string[];
  target_team_name: string;
  target_team_slug: string;
  target_team_member_count: number;
  is_already_member: boolean;
  verdict: "GO" | "NO-GO";
  is_ready: boolean;
  blockers: string[];
}
