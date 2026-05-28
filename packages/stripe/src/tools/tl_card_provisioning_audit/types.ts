import type { CardProvisioningAuditParams } from "./schema.js";

export type { CardProvisioningAuditParams };

// ─── API response types ───────────────────────────────────────────

export interface AccountResponse {
  id: string;
  capabilities?: { card_issuing?: string };
  charges_enabled: boolean;
  created: number;
}

export interface IssuingCardShipping {
  status: string | null;
  tracking_number: string | null;
  carrier: string | null;
}

export interface IssuingCard {
  id: string;
  cardholder: string;
  status: string;
  type: string;
  last4: string;
  created: number;
  shipping?: IssuingCardShipping | null;
}

export interface IssuingCardDetail {
  id: string;
  cardholder: string;
  status: string;
  last4: string;
  exp_month?: number;
  exp_year?: number;
  type: string;
  cancellation_reason?: string | null;
  shipping?: {
    status: string | null;
    tracking_number: string | null;
    carrier: string | null;
    eta?: number | null;
  } | null;
}

export interface CardListResponse {
  data: IssuingCard[];
  has_more: boolean;
}

// ─── Transformation output types ─────────────────────────────────

export interface AccountCapacity {
  accountId: string;
  cardIssuingStatus: string;
  isCapable: boolean;
}

export interface DuplicateCheckResult {
  cardholderId: string;
  existingCardCount: number;
  existingCardIds: string[];
  isDuplicate: boolean;
}

export interface EnrichedFailure {
  id: string;
  last4: string;
  cardholderId: string;
  actualStatus: string;
  expectedStatus: string;
  shippingStatus: string | null;
  trackingNumber: string | null;
  cancellationReason: string | null;
}

export interface AuditSummary {
  totalCardholdersAudited: number;
  confirmedCount: number;
  failureCount: number;
  duplicateCount: number;
  cardIssuingStatus: string;
}
