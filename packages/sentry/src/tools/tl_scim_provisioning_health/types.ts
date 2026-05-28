import type { ScimProvisioningHealthParams } from "./schema.js";

export type { ScimProvisioningHealthParams };

export interface ScimUserNormalized {
  id: string;
  userName: string;
  active: boolean;
  email: string;
  displayName: string;
  created: string | null;
}

export interface NativeMemberNormalized {
  id: string;
  email: string;
  role: string;
  pending: boolean;
  dateCreated: string;
  teamSlugs: string[];
}

export interface NativeTeamNormalized {
  id: string;
  slug: string;
  name: string;
  memberCount: number;
}

export interface UserCorrelation {
  matched_users: Array<{ scim_user: ScimUserNormalized; native_member: NativeMemberNormalized }>;
  orphaned_scim: ScimUserNormalized[];
  shadow_members: NativeMemberNormalized[];
}

export interface InactiveMismatch {
  email: string;
  scim_id: string;
  member_id: string;
  member_role: string;
}

export interface GroupDrift {
  group_name: string;
  scim_member_count: number;
  native_member_count: number;
  in_scim_not_native: string[];
  in_native_not_scim: string[];
}

export interface HealthSummary {
  total_scim: number;
  total_native_members: number;
  matched_count: number;
  orphaned_scim_count: number;
  shadow_member_count: number;
  inactive_mismatch_count: number;
  group_drift_detected: boolean;
  has_issues: boolean;
}

export interface ScimListResponse {
  schemas: string[];
  totalResults: number;
  startIndex: number;
  itemsPerPage: number;
  Resources: Array<{
    id: string;
    userName: string;
    active: boolean;
    emails: Array<{ value: string; primary: boolean }>;
    name: { givenName: string; familyName: string };
    meta: { resourceType: string; created: string };
  }>;
}

export interface ScimGroupResponse {
  id: string;
  displayName: string;
  members: Array<{ value: string; display: string }>;
  meta: { resourceType: string; created: string; lastModified: string };
}
