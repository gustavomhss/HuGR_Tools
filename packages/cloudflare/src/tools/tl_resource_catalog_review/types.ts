import type { ResourceCatalogReviewParams } from "./schema.js";

export type { ResourceCatalogReviewParams };

// ─── API response types ──────────────────────────────────────────

export interface ApplicationListItem {
  id: string;
  name: string;
  version: string;
  created_on: string;
  modified_on: string;
  account_id: string;
  status: string;
}

export interface ApplicationDetail extends ApplicationListItem {
  description: string | null;
}

export interface ApplicationClassified extends ApplicationDetail {
  days_since_modified: number;
  freshness_classification: "current" | "stale" | "deprecated";
}

export interface ApplicationListResponse {
  result: ApplicationListItem[];
  result_info: { count: number; total_count: number };
  success: boolean;
}

export interface ApplicationDetailResponse {
  result: {
    id: string;
    name: string;
    version: string;
    created_on: string;
    modified_on: string;
    account_id: string;
    status: string;
    description: string;
  };
  success: boolean;
}

export interface AccountResponse {
  result: {
    id: string;
    name: string;
    created_on: string;
    settings: Record<string, unknown>;
  };
  success: boolean;
}

// ─── Aggregate / enrichment types ───────────────────────────────

export interface CatalogSummary {
  total_count: number;
  current_count: number;
  stale_count: number;
  deprecated_count: number;
}

export interface AccountInfo {
  id: string;
  name: string;
  status: string;
}
