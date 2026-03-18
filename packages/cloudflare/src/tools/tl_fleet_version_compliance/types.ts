import type { FleetVersionComplianceParams } from "./schema.js";

export type { FleetVersionComplianceParams };

// ─── API response types ──────────────────────────────────────────

export interface DeviceRecord {
  id: string;
  name: string;
  version: string;
  last_seen: string;
  os_version?: string;
  os_distro_name?: string;
  email?: string;
  user?: { id: string; email: string; name: string };
  deleted: boolean;
  active?: boolean;
}

export interface DevicesResponse {
  result: DeviceRecord[];
  result_info?: { page: number; per_page: number; count: number; total_count: number };
}

export interface PolicyRecord {
  policy_id: string;
  name: string;
  description?: string;
  precedence: number;
  enabled: boolean;
  match?: string;
  service_mode_v2?: { mode: string; port: number };
  exclude?: Array<{ address: string; description?: string }>;
  include?: Array<{ address: string; description?: string }>;
  fallback_domains?: Array<{ suffix: string }>;
}

export interface PoliciesResponse {
  result: PolicyRecord[];
}

export interface PostureRule {
  id: string;
  name: string;
  type: string;
  description?: string;
  schedule?: string;
  expiration?: string;
  match?: Array<{ platform: string }>;
  input?: { version?: string; operator?: string; os?: string };
}

export interface PostureResponse {
  result: PostureRule[];
}

export interface FleetStatusBreakdown {
  status: string;
  count: number;
  pct: number;
}

export interface FleetStatusResponse {
  result: {
    devices_total: number;
    devices_with_connectivity_issues?: number;
    connectivity_percentage: number;
    breakdown: FleetStatusBreakdown[];
  } | null;
}

// ─── Computed types ──────────────────────────────────────────────

export interface VersionGroup {
  version: string;
  count: number;
  is_compliant: boolean;
}

export interface ComplianceSummary {
  total: number;
  compliant: number;
  non_compliant: number;
  compliant_pct: number;
  unique_versions: number;
}

export interface PolicySummaryItem {
  policy_id: string;
  name: string;
  precedence: number;
  enabled: boolean;
  split_tunnel_mode: string;
  split_tunnel_entry_count: number;
}

export interface FleetHealth {
  devices_total: number;
  connectivity_pct: number;
  breakdown: FleetStatusBreakdown[];
}

