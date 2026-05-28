import type { TeamProvisioningReadinessParams } from "./schema.js";

export type { TeamProvisioningReadinessParams };

export interface TeamItem {
  id: string;
  name: string;
  description: string;
}

export interface UserItem {
  id: string;
  name: string;
  email: string;
  role: string;
}

export interface LicenseAllocationItem {
  user: { id: string; name: string };
  license: { id: string; name: string; valid_roles: string[] };
}

export interface TagItem {
  id: string;
  label: string;
}

export interface UserLicenseStatus {
  user_id: string;
  user_name: string;
  user_email: string;
  found: boolean;
  has_license: boolean;
  license_name: string | null;
}

export interface ReadinessSummary {
  ready_to_provision: boolean;
  name_conflict: boolean;
  missing_users_count: number;
  unlicensed_users_count: number;
  invalid_tags_count: number;
}
