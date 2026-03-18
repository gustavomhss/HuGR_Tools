import type { HyperdrivePerformanceAuditParams } from "./schema.js";

export type { HyperdrivePerformanceAuditParams };

export interface HyperdriveOrigin {
  database: string;
  host: string;
  port: number;
  scheme: string;
  user: string;
}

export interface HyperdriveCaching {
  disabled: boolean;
  max_age: number;
  stale_while_revalidate: number;
}

export interface HyperdriveConfig {
  id: string;
  name: string;
  origin: HyperdriveOrigin;
  caching: HyperdriveCaching;
}

export interface HyperdriveConfigResponse {
  result: HyperdriveConfig;
  success: boolean;
  errors: unknown[];
}

export interface HyperdriveListResponse {
  result: HyperdriveConfig[];
  success: boolean;
  result_info: { count: number; total_count: number };
}

export interface D1DatabaseResult {
  uuid: string;
  name: string;
  version: string;
  num_tables: number;
  file_size: number;
  created_at: string;
}

export interface D1DatabaseResponse {
  result: D1DatabaseResult | null;
  success: boolean;
}

export interface WorkerScript {
  id: string;
  etag: string;
  created_on: string;
  modified_on: string;
}

export interface WorkerListResponse {
  result: WorkerScript[];
  success: boolean;
  result_info: { count: number; total_count: number };
}

export interface ComparisonRow {
  name: string;
  id: string;
  caching_enabled: string;
  max_age_s: string;
  stale_while_revalidate_s: string;
  same_origin_host: string;
}

export interface ComparisonAggregates {
  peersWithCachingEnabled: number;
  peerCount: number;
  avgMaxAge: number;
}

export interface D1Baseline {
  uuid: string;
  name: string;
  num_tables: number;
  file_size_bytes: number;
  created_at: string;
}

export interface WorkerRow {
  script_name: string;
  created_on: string;
  modified_on: string;
}
