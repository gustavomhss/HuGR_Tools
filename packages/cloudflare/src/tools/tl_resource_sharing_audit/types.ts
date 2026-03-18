import type { ResourceSharingAuditParams } from "./schema.js";

// Re-export params type
export type { ResourceSharingAuditParams };

// ─── API Response types ──────────────────────────────────────────

export interface OrgAccountEntry {
  id: string;
  name: string;
  type: string;
  created_on: string;
}

export interface OrgAccountsResponse {
  result: OrgAccountEntry[];
  result_info: { page: number; per_page: number; count: number; total_count: number };
  success: boolean;
  errors: unknown[];
}

export interface AccountResult {
  id: string;
  name: string;
  type: string;
  created_on: string;
  settings: Record<string, unknown>;
}

export interface AccountResponse {
  result: AccountResult;
  success: boolean;
  errors: unknown[];
}

export interface ShareEntry {
  id: string;
  name: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface SharesResponse {
  result: ShareEntry[];
  result_info: { page: number; per_page: number; count: number; total_count: number };
  success: boolean;
  errors: unknown[];
}

export interface RecipientEntry {
  id: string;
  account_id: string;
  status: string;
  created_at: string;
}

export interface RecipientsResponse {
  result: RecipientEntry[];
  result_info: { page: number; per_page: number; count: number; total_count: number };
  success: boolean;
  errors: unknown[];
}

// ─── Internal transformed types ──────────────────────────────────

export interface EnrichedRecipient {
  id: string;
  account_id: string;
  status: string;
  created_at: string;
  in_org: boolean;
}

export interface EnrichedShare {
  share_id: string;
  share_name: string;
  status: string;
  created_at: string;
  updated_at: string;
  account_name: string;
  recipients: EnrichedRecipient[];
}

export interface RecipientMembership {
  id: string;
  name: string;
  in_org: boolean;
}

export interface ComplianceResult {
  is_source_in_org: boolean;
  recipients_out_of_org: string[];
  has_violations: boolean;
  violation_count: number;
  total_shares: number;
}
