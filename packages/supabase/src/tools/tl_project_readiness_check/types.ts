import type { ProjectReadinessCheckParams } from "./schema.js";

export type { ProjectReadinessCheckParams };

export interface OrgItem {
  slug: string;
  name: string;
  created_at: string;
}

export interface OrgProjectItem {
  ref: string;
  name: string;
  status: string;
  region: string;
  organization_id: string;
  created_at: string;
}

export interface RegionItem {
  id: string;
  name: string;
}

export interface RegionsResponse {
  regions: RegionItem[];
}

export interface ProjectDetail {
  ref: string;
  name: string;
  status: string;
  region: string;
  organization_id: string;
  created_at: string;
  db_version: string;
}

export interface ServiceHealth {
  name: string;
  status: string;
  error: string;
}

export interface HealthResponse {
  services: ServiceHealth[];
}

export interface BranchDetail {
  branch_id_or_ref: string;
  name: string;
  status: string;
  project_ref: string;
  created_at: string;
  is_default: boolean;
}

export interface BranchDiff {
  diff_ddl: string;
}

export interface OrgCheck {
  exists: boolean;
  org: OrgItem;
}

export interface ConflictCheck {
  conflict: boolean;
  conflicting_project: OrgProjectItem | null;
}

export interface RegionValidation {
  valid: boolean | null;
  available_ids: string[];
  degraded: boolean;
}

export interface ProjectStatusCheck {
  project_active: boolean;
  polling_needed: boolean;
  status: string;
  project: { ref: string; name: string; region: string; created_at: string };
}

export interface HealthSummary {
  composite_ready: boolean | null;
  services: ServiceHealth[];
  unhealthy_services: ServiceHealth[];
  degraded: boolean;
}

export interface BranchStatusCheck {
  branch_active: boolean;
  polling_needed: boolean;
  status: string;
  branch: { branch_id_or_ref: string; name: string; project_ref: string; created_at: string };
}

export interface SchemaValidation {
  valid: boolean;
  found_migrations: string[];
  unexpected_migrations: string[];
  missing_migrations: string[];
}

export interface PreflightCheckRow {
  Check: string;
  Status: string;
  Detail: string;
}
