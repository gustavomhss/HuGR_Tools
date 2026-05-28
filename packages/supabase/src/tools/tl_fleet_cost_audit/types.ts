import type { FleetCostAuditParams } from "./schema.js";

export type { FleetCostAuditParams };

export interface OrganizationItem {
  slug: string;
  name: string;
  created_at: string;
}

export interface ProjectItem {
  ref: string;
  name: string;
  status: string;
  region: string;
  organization_id: string;
  created_at: string;
  db_version: string;
}

export interface ActiveProject {
  ref: string;
  name: string;
  status: string;
  region: string;
  organization_id: string;
  created_at: string;
  db_version: string;
  org_slug: string;
  org_name: string;
}

export interface BillingAddonItem {
  addon_variant: string;
  type: string;
  name: string;
}

export interface BillingAddonResponse {
  addons: BillingAddonItem[];
}

export interface ProjectWithAddons extends ActiveProject {
  addons: BillingAddonItem[];
  addon_count: number;
  is_candidate: boolean;
}

export interface PauseCandidate {
  ref: string;
  name: string;
  org_slug: string;
  org_name: string;
  org_classification: string;
  region: string;
  status: string;
  created_at: string;
}
