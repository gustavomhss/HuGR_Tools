import type { AccountCapabilityAuditParams } from "./schema.js";

export type { AccountCapabilityAuditParams };

export interface AccountRequirements {
  disabled_reason: string | null;
  currently_due: string[];
  eventually_due: string[];
}

export interface AccountSummary {
  id: string;
  email: string;
  business_type: string;
  capabilities: Record<string, string>;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  requirements: AccountRequirements;
}

export interface AccountListResponse {
  data: AccountSummary[];
  has_more: boolean;
}

export interface AccountDetailRequirements extends AccountRequirements {
  past_due: string[];
  pending_verification: string[];
}

export interface AccountDetail {
  id: string;
  email: string;
  display_name?: string;
  business_type: string;
  capabilities: Record<string, string>;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  requirements: AccountDetailRequirements;
}

export type Severity = "CRITICAL" | "WARNING" | "PENDING" | "INFO";

export interface ClassifiedAccount {
  id: string;
  email: string;
  business_type: string;
  capabilities: Record<string, string>;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  requirements: AccountDetailRequirements;
  severity: Severity;
  enriched: boolean;
}

export interface SummaryStats {
  totalScanned: number;
  totalGaps: number;
  criticalCount: number;
  warningCount: number;
  pendingCount: number;
  compliantCount: number;
  isTruncated: boolean;
}
