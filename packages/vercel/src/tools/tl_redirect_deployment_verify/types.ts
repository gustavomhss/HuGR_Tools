import type { RedirectDeploymentVerifyParams } from "./schema.js";

export type { RedirectDeploymentVerifyParams };

export interface BulkRedirectEntry {
  id: string;
  from: string;
  to: string;
  status: number;
  permanent: boolean;
}

export interface BulkRedirectListResponse {
  redirects: BulkRedirectEntry[];
  pagination: {
    count: number;
    next: string | null;
  };
}

export interface BulkRedirectCountResponse {
  total: number;
}

export interface DeltaInfo {
  mode: string;
  current_count: number;
  expected_count: number | null;
  delta: number | null;
  verdict: "BASELINE" | "PASS" | "FAIL";
}

export interface StatusDistributionRow {
  status: number;
  count: number;
  percentage: number;
}

export interface RedirectSampleEntry {
  from: string;
  to: string;
  status: number;
}
