import type { AddressMapAuditParams } from "./schema.js";

export type { AddressMapAuditParams };

// ─── API response shapes ──────────────────────────────────────────

export interface AddressMapListItem {
  id: string;
  description: string;
  enabled: boolean;
  can_delete: boolean;
  can_modify_ips: boolean;
  routing: string | null;
}

export interface AddressMapListResponse {
  result: AddressMapListItem[];
  result_info: { count: number; total_count: number };
  success: boolean;
  errors: unknown[];
}

export interface AddressMapDetailResult {
  id: string;
  description: string;
  enabled: boolean;
  routing: string | null;
  can_delete: boolean;
  can_modify_ips: boolean;
  ips: Array<{ ip: string }>;
  zones: Array<{ zone_id: string; zone_name: string }>;
  memberships: Array<{ identifier: string; identifier_type: string; can_delete: boolean }>;
}

export interface AddressMapDetailResponse {
  result: AddressMapDetailResult;
  success: boolean;
  errors: unknown[];
}

export interface LeaseItem {
  id: string;
  ip: string;
  prefix_id: string;
  address_map_id: string;
  status: string;
  expires_at: string;
}

export interface LeaseListResponse {
  result: LeaseItem[];
  result_info: { count: number };
  success: boolean;
  errors: unknown[];
}

export interface PrefixItem {
  id: string;
  cidr: string;
  account_id: string;
  advertised: boolean;
  approved: string;
  created_at: string;
  description: string;
  on_demand_enabled: boolean;
}

export interface PrefixListResponse {
  result: PrefixItem[];
  result_info: { count: number; total_count: number };
  success: boolean;
  errors: unknown[];
}

export interface DelegationItem {
  id: string;
  prefix_id: string;
  cidr: string;
  account_tag: string;
  created_at: string;
}

export interface PrefixDelegationsResponse {
  result: DelegationItem[];
  result_info: { count: number };
  success: boolean;
  errors: unknown[];
}

// ─── Derived / transformed types ─────────────────────────────────

export interface EnrichedMap {
  id: string;
  description: string;
  enabled: boolean;
  routing: string;
  can_delete: boolean;
  can_modify_ips: boolean;
  ips: Array<{ ip: string }>;
  zones: Array<{ zone_id: string; zone_name: string }>;
  memberships: Array<{ identifier: string; identifier_type: string; can_delete: boolean }>;
}

export interface PrefixWithDelegations extends PrefixItem {
  delegations: DelegationItem[];
}

export interface OrphanedIP {
  address_map_id: string;
  map_description: string;
  ip: string;
}

export interface StaleZone {
  address_map_id: string;
  map_description: string;
  zone_id: string;
  zone_name: string;
  reason: "MAP_HAS_NO_IPS" | "MAP_DISABLED_WITH_ZONES";
}

export interface StaleDelegation {
  prefix_id: string;
  prefix_cidr: string;
  delegation_id: string;
  delegation_cidr: string;
  delegated_to_account: string;
  created_at: string;
}

export interface RemediationItem {
  type: string;
  entity_id: string;
  detail: string;
  context: string;
  recommendation: string;
}
