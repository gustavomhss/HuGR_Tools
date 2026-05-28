import type { AccessPermissionsAuditParams } from "./schema.js";

export type { AccessPermissionsAuditParams };

export interface TeamResponse {
  id: string;
  name: string;
  slug: string;
  plan: string;
  memberCount: number;
  createdAt: number;
}

export interface TeamMember {
  uid: string;
  username: string;
  email: string;
  role: string;
  createdAt: number;
}

export interface TeamMembersResponse {
  members: TeamMember[];
  pagination: { count: number; next: number | null };
}

export interface AccessGroupListItem {
  id: string;
  name: string;
  teamId: string;
  projectCount: number;
  createdAt: string;
}

export interface AccessGroupsResponse {
  accessGroups: AccessGroupListItem[];
  pagination: { count: number; next: string | null };
}

export interface AccessGroupDetail {
  id: string;
  name: string;
  teamId: string;
  projectCount: number;
  memberCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AccessGroupMember {
  uid: string;
  username: string;
  email: string;
  role: string;
}

export interface AccessGroupMembersResponse {
  members: AccessGroupMember[];
  pagination: { count: number; next: string | null };
}

export interface EnrichedGroup {
  id: string;
  name: string;
  teamId: string;
  projectCount: number;
  createdAt: string;
  memberCount: number | null;
  updatedAt: string | null;
  members: AccessGroupMember[];
}

export interface ComplianceRow {
  groupName: string;
  groupId: string;
  memberUid: string;
  memberUsername: string;
  memberEmail: string;
  memberRole: string;
  projectCount: number;
  groupCreatedAt: string;
}

export interface GhostEntry {
  accessGroupName: string;
  accessGroupId: string;
  ghostUid: string;
  ghostUsername: string;
  ghostEmail: string;
  ghostRole: string;
}

export interface QuarterlyAuditResult {
  mode: "quarterly_audit";
  complianceRows: ComplianceRow[];
  summary: {
    totalGroups: number;
    totalMembers: number;
    totalProjects: number;
    auditMode: "quarterly_audit";
  };
}

export interface GhostSweepResult {
  mode: "ghost_sweep";
  ghostEntries: GhostEntry[];
  summary: {
    totalGroupsScanned: number;
    totalMembersScanned: number;
    ghostCount: number;
    affectedGroupCount: number;
    sweepMode: "ghost_sweep";
  };
}

export type AuditResult = QuarterlyAuditResult | GhostSweepResult;
