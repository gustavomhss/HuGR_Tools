import type { AccessGroupRestructureAuditParams } from "./schema.js";

export type { AccessGroupRestructureAuditParams };

// c1 / c2 / c3 response shape
export interface AccessGroupItem {
  id: string;
  name: string;
  teamId: string;
  projectCount: number;
  createdAt: string;
}

// c4 response element
export interface AccessGroupMember {
  uid: string;
  username: string;
  email: string;
  role: string;
  createdAt: number;
}

// c5 response element
export interface AccessGroupProject {
  projectId: string;
  name: string;
  role: string;
}

// c6 response element
export interface TeamItem {
  id: string;
  slug: string;
  name: string;
  plan: string;
  memberCount: number;
}

// c7 response element
export interface ProjectItem {
  id: string;
  name: string;
  framework: string;
  teamId: string;
  live: boolean;
}

// t4 output — member enriched with team name
export interface EnrichedMember {
  uid: string;
  username: string;
  email: string;
  role: string;
  team_name: string | null;
}

// t5 output — project enriched with framework and live status
export interface EnrichedProject {
  projectId: string;
  name: string;
  role: string;
  framework: string | null;
  live: boolean | null;
}

// t6 output — computed migration delta
export interface MigrationDelta {
  source_group_name: string;
  target_group_name: string;
  member_count: number;
  needs_migration_count: number;
  source_project_count: number;
  target_project_count: number;
  migration_coverage_pct: number;
}
