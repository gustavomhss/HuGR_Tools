import type { NetworkThreatViewParams } from "./schema.js";

export type { NetworkThreatViewParams };

export interface NetworkBan {
  ip_address: string;
  reason: string;
  created_at: string;
  project_ref: string;
  type: string;
}

export interface NetworkBanResponse {
  bans: NetworkBan[];
}

export interface NetworkRestrictionResponse {
  allowed_cidr_ranges: string[];
  status: string;
  applied_at: string | null;
}

export interface EnrichedBan {
  ip_address: string;
  reason: string;
  created_at: string;
  project_ref: string;
  type: string;
  inAllowlist: boolean | null;
}

export interface ThreatSummary {
  banCount: number;
  cidrCount: number;
  overlapsCount: number;
  c2Degraded: boolean;
}
