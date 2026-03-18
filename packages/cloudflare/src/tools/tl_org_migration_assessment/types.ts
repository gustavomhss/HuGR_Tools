import type { OrgMigrationAssessmentParams } from "./schema.js";

export type { OrgMigrationAssessmentParams };

export interface OrganizationResult {
  id: string;
  name: string;
  status: string;
  created_on: string;
}

export interface AccountResult {
  id: string;
  name: string;
  type: string;
  status: string;
}

export interface AccountDetailResult {
  id: string;
  name: string;
  type: string;
  status: string;
  settings?: {
    enforce_twofactor?: boolean;
    use_account_custom_ns_by_default?: boolean;
  };
  created_on: string;
}

export interface EntitlementResult {
  id: string;
  status: string;
  billable_unit: string;
  allocated_by: string;
}

export interface MemberResult {
  id: string;
  user: { id: string; email: string };
  status: string;
  roles: Array<{ id: string; name: string }>;
}

export interface SubsidiaryConfigRow {
  account_id: string;
  name: string;
  type: string;
  status: string;
  present_in_source: boolean;
  enforce_twofactor: boolean | null;
}

export interface EntitlementAnalysis {
  pre_total: number;
  pre_active_count: number;
  post_total: number;
  post_active_count: number;
  entitlement_delta: number;
  pre_entitlements: EntitlementResult[];
  post_entitlements: EntitlementResult[];
}

export interface MigrationVerification {
  migrated: AccountResult[];
  accounts_missing: string[];
  migration_success: boolean;
  post_account_total: number;
}
