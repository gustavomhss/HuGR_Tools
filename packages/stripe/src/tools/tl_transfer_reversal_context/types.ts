import type { TransferReversalContextParams } from "./schema.js";

export type { TransferReversalContextParams };

// ─── API response shapes ─────────────────────────────────────────

export interface ReversalData {
  id: string;
  object: string;
  amount: number;
  currency: string;
  created: number;
  transfer: string;
  metadata: Record<string, string>;
}

export interface TransferResponse {
  id: string;
  object: string;
  amount: number;
  currency: string;
  destination: string;
  description: string | null;
  created: number;
  reversed: boolean;
  amount_reversed: number;
  reversals: {
    object: string;
    data: ReversalData[];
    total_count: number;
    has_more: boolean;
  };
  source_transaction: string | null;
  transfer_group: string | null;
  livemode: boolean;
  metadata: Record<string, string>;
}

export interface ReversalsListResponse {
  object: string;
  data: ReversalData[];
  has_more: boolean;
  total_count: number;
}

export interface AccountResponse {
  id: string;
  object: string;
  email: string;
  business_profile: {
    name: string | null;
  };
  charges_enabled: boolean;
  payouts_enabled: boolean;
  capabilities: Record<string, string>;
  created: number;
}

export interface BalanceEntry {
  amount: number;
  currency: string;
}

export interface BalanceResponse {
  object: string;
  available: BalanceEntry[];
  pending: BalanceEntry[];
  livemode: boolean;
}

// ─── Internal domain types ───────────────────────────────────────

export interface TransferDetails {
  id: string;
  amount: number;
  amount_display: string;
  currency: string;
  destination: string;
  description: string;
  created: string;
  reversed: boolean;
  amount_reversed: number;
  reversals_total_count: number;
  source_transaction: string;
  transfer_group: string;
}

export interface ReversalItem {
  id: string;
  amount_display: string;
  currency: string;
  created_display: string;
}

export interface RecipientAccount {
  id: string;
  email: string;
  business_name: string | null;
  charges_enabled: boolean;
  payouts_enabled: boolean;
}

export interface PlatformBalance {
  platformAvailableRaw: number | null;
  platformAvailableDisplay: string | null;
  platformCurrency: string;
}

export interface FeasibilityAssessment {
  alreadyFullyReversed: boolean;
  existingReversalCount: number;
  partiallyReversed: boolean;
  remainingAmount: number;
  remainingAmountDisplay: string;
  fullReversalFeasible: boolean | null;
  recipientPayoutsEnabled: boolean | null;
  feasibilityLines: string[];
}
