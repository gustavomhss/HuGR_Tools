import type { RedirectCollectionAuditParams } from "./schema.js";

export type { RedirectCollectionAuditParams };

export interface BulkRedirectItem {
  id: string;
  from: string;
  to: string;
  status: number;
  teamId: string;
}

export interface BulkRedirectListResponse {
  redirects: BulkRedirectItem[];
  pagination: {
    count: number;
    next: string | null;
    prev: string | null;
  };
}

export interface BulkRedirectCountResponse {
  count: number;
}

export interface EnrichedRedirect extends BulkRedirectItem {
  is_open_redirect: boolean;
  redirect_type: string;
}

export interface AuditSummary {
  total_api_count: number;
  listed_count: number;
  open_redirect_count: number;
  by_status: Record<string, number>;
  count_match: boolean;
  expected_count_match: boolean | null;
}
