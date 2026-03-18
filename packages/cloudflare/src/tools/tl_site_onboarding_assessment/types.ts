import type { SiteOnboardingAssessmentParams } from "./schema.js";

export type { SiteOnboardingAssessmentParams };

// ─── API Response Item Types ──────────────────────────────────

export interface SiteApiItem {
  id: string;
  name: string;
  description: string;
  location: { lat: number; lon: number };
  connector: { id: string; name: string };
  ha_mode: boolean;
}

export interface ConnectorApiItem {
  id: string;
  name: string;
  activated: boolean;
  interrupt_window_duration_hours: number;
  device: { serial_number: string; firmware_version: string };
}

export interface RouteApiItem {
  id: string;
  prefix: string;
  nexthop: string;
  priority: number;
  region: string;
  description: string;
}

export interface InterconnectApiItem {
  id: string;
  name: string;
  facility: string;
  status: string;
  speed: number;
  description: string;
}

export interface PrefixApiItem {
  id: string;
  cidr: string;
  description: string;
  approved: string;
  on_demand_locked: boolean;
  advertised: boolean;
  delegated: boolean;
}

export interface AccountApiResult {
  id: string;
  name: string;
  settings: {
    enforce_twofactor?: boolean;
    use_account_custom_ns_by_default?: boolean;
  };
}

// ─── API Response Envelope Types ──────────────────────────────

export interface SitesResponse {
  result: SiteApiItem[] | null;
  result_info?: { count: number; total_count: number };
}

export interface ConnectorsResponse {
  result: ConnectorApiItem[] | null;
}

export interface RoutesResponse {
  result: RouteApiItem[] | null;
  result_info?: { count: number; total_count: number };
}

export interface InterconnectsResponse {
  result: InterconnectApiItem[] | null;
}

export interface PrefixesResponse {
  result: PrefixApiItem[] | null;
}

export interface AccountGetResponse {
  result: AccountApiResult | null;
}

// ─── Computed / Available Prefix Type ─────────────────────────

export interface AvailablePrefixItem {
  cidr: string;
  advertised: boolean;
  approved: string;
  description: string;
}

// ─── Site Design Baseline (t9 merge output) ───────────────────

export interface SiteDesignBaseline {
  accountId: string;
  accountName: string;
  accountSettings: Record<string, unknown>;
  existingSites: SiteApiItem[];
  existingSiteCount: number;
  connectors: ConnectorApiItem[];
  connectorCount: number;
  activatedConnectorCount: number;
  routeTable: RouteApiItem[];
  routeCount: number;
  usedCidrs: string[];
  targetedInterconnects: InterconnectApiItem[];
  targetedInterconnectCount: number;
  availablePrefixes: AvailablePrefixItem[];
  availablePrefixCount: number;
  targetLocation: string;
}
