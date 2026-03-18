import type { CloudOnrampDiscoveryParams } from "./schema.js";

export type { CloudOnrampDiscoveryParams };

// ─── Setup step ──────────────────────────────────────────────────

export interface SetupStep {
  title: string;
  description: string;
  required: boolean;
  completed: boolean;
}

// ─── Address space analysis ──────────────────────────────────────

export interface AddressSpaceAnalysis {
  allocated_cidrs: string[];
  available_ranges: string[];
  vpc_cidrs: string[];
  conflicts: Array<{ vpc_cidr: string; conflicts_with: string }>;
  conflict_count: number;
}

// ─── API response shapes ─────────────────────────────────────────

export interface ProviderResponse {
  result: Array<{
    id: string;
    name: string;
    cloud_type: string;
    status: string;
    created_at: string;
    updated_at: string;
  }>;
  result_info?: { count: number; total_count: number };
}

export interface SetupResponse {
  result: {
    steps: SetupStep[];
  };
}

export interface CatalogSyncResponse {
  result: Array<{
    id: string;
    name: string;
    provider_id: string;
    status: string;
    last_sync_at: string;
    resources_discovered: number;
  }>;
}

export interface ResourceResponse {
  result: Array<{
    id: string;
    name: string;
    type: string;
    region: string;
    cloud_type: string;
    cidr: string;
    route_tables: string[];
  }>;
}

export interface AddressSpaceResponse {
  result: {
    prefixes: Array<{
      cidr: string;
      status: string;
      allocated: boolean;
    }>;
    available_ranges: string[];
  };
}

export interface PolicyResponse {
  result: Array<{
    id: string;
    name: string;
    description: string;
    cloud_type: string | null | undefined;
    resource_types: string[];
  }>;
}
