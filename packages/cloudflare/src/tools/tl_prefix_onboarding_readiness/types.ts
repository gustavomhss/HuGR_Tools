import type { PrefixOnboardingReadinessParams } from "./schema.js";

export type { PrefixOnboardingReadinessParams };

// ─── API response shapes ─────────────────────────────────────────

export interface ExistingPrefix {
  id: string;
  cidr: string;
  description: string;
  approved: string;
  bgp_asn: number;
  on_demand_enabled: boolean;
  created_at: string;
  modified_at: string;
}

export interface BgpPrefix {
  id: string;
  cidr: string;
  on_demand_enabled: boolean;
  on_demand_locked: boolean;
  advertised: boolean;
  advertised_prefix_count: number;
  service_binding_count: number;
}

export interface AccountResult {
  id: string;
  name: string;
  type: string;
  settings: Record<string, unknown>;
  created_on: string;
}

// ─── Derived / computed shapes ───────────────────────────────────

export interface ServiceItem {
  id: string;
  name: string;
  type: string;
  is_target: boolean;
}

export interface ConflictResult {
  id: string;
  cidr: string;
  description: string;
  approved: string;
  overlap_type: string;
}

export interface ReadinessSummary {
  conflict_status: string;
  conflict_count: number;
  bgp_pattern_count: number;
  services_available_count: number;
  target_service_available: boolean;
  ready_to_onboard: boolean;
  account_name: string | null;
}
