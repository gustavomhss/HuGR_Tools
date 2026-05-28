import type { AccessPostureSnapshotParams } from "./schema.js";

export type { AccessPostureSnapshotParams };

// c1 response shape — array element
export interface ApiKey {
  id: string;
  name: string;
  api_key: string;
  prefix?: string;
  type: string;
  hash: string;
  description?: string;
}

// c2 response shape
export interface NetworkRestrictionResponse {
  allowed_ipv4_cidrs?: string[];
  status?: string;
}

// t2 transform output — one row per CIDR
export interface NetworkRestrictionEntry {
  cidr: string;
  status: string;
}

// c3 response shape
export interface SslEnforcementResponse {
  appliedSuccessfully?: boolean;
  currentConfig?: { database?: { enabled?: boolean } };
  requestedConfig?: { database?: { enabled?: boolean } };
}

// t3 transform output
export interface SslPolicy {
  ssl_enabled: boolean;
  applied_successfully: boolean;
  pending_change: boolean;
}
