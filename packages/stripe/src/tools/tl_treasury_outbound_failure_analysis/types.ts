import type { TreasuryOutboundFailureAnalysisParams } from "./schema.js";

export type { TreasuryOutboundFailureAnalysisParams };

// ─── API response shapes ──────────────────────────────────────────

export interface OutboundPaymentListItem {
  id: string;
  object: string;
  amount: number;
  currency: string;
  status: string;
  created: number;
  financial_account: string;
  description: string;
  statement_descriptor: string;
  destination_payment_method: string;
  returned_details: { code: string; transaction: string } | null;
  status_transitions: {
    canceled_at: number | null;
    failed_at: number | null;
    posted_at: number | null;
    processing_at: number | null;
    returned_at: number | null;
  } | null;
  transaction: string;
}

export interface OutboundPaymentListResponse {
  object: string;
  data: OutboundPaymentListItem[];
  has_more: boolean;
}

export interface OutboundPaymentDetail {
  id: string;
  object: string;
  amount: number;
  currency: string;
  status: string;
  created: number;
  financial_account: string;
  description: string;
  statement_descriptor: string;
  destination_payment_method: string;
  destination_payment_method_details: {
    type: string;
    us_bank_account?: {
      account_holder_type: string;
      account_type: string;
      bank_name: string;
      fingerprint: string;
      last4: string;
      network: string;
      routing_number: string;
    };
  } | null;
  end_user_details: { ip_address: string | null; present: boolean } | null;
  expected_arrival_date: number | null;
  returned_details: { code: string; transaction: string } | null;
  status_transitions: {
    canceled_at: number | null;
    failed_at: number | null;
    posted_at: number | null;
    processing_at: number | null;
    returned_at: number | null;
  } | null;
  transaction: string;
  metadata: Record<string, unknown>;
}

export interface FinancialAccount {
  id: string;
  object: string;
  status: string;
  country: string;
  created: number;
  supported_currencies: string[];
  active_features: string[];
  pending_features: string[];
  restricted_features: string[];
  balance: {
    cash: Record<string, number>;
    inbound_pending: Record<string, number>;
    outbound_pending: Record<string, number>;
  };
  financial_addresses: Array<{
    type: string;
    supported_networks?: string[];
    aba?: {
      account_number: string;
      account_number_last4: string;
      routing_number: string;
      bank_name: string;
    };
  }>;
  livemode: boolean;
  metadata: Record<string, unknown>;
}

export interface TransactionEntryItem {
  id: string;
  object: string;
  created: number;
  currency: string;
  effective_at: number;
  financial_account: string;
  flow: string;
  flow_type: string;
  balance_impact: {
    cash: number;
    inbound_pending: number;
    outbound_pending: number;
  };
  transaction: string;
  type: string;
}

export interface TransactionEntriesListResponse {
  object: string;
  data: TransactionEntryItem[];
  has_more: boolean;
}

// ─── Normalized / derived types ───────────────────────────────────

export interface NormalizedPayment {
  id: string;
  amount_cents: number;
  currency: string;
  status: string;
  return_code: string;
  created_ts: number;
  returned_at_ts: number | null;
  canceled_at_ts: number | null;
  destination_payment_method: string;
  transaction: string;
}

export interface FailureCodeSummaryItem {
  return_code: string;
  count: number;
  percentage: string;
}

export interface NormalizedDetailedPayment {
  id: string;
  amount_cents: number;
  currency: string;
  status: string;
  return_code: string;
  return_transaction: string | null;
  destination_bank_name: string;
  destination_last4: string;
  destination_routing: string;
  destination_network: string;
  description: string;
  statement_descriptor: string;
  created_ts: number;
  processing_at_ts: number | null;
  posted_at_ts: number | null;
  returned_at_ts: number | null;
  metadata: Record<string, unknown>;
}

export interface BalanceContext {
  currency: string;
  current_cash_cents: number;
  current_outbound_pending_cents: number;
  total_outbound_cash_impact_cents: number;
  reconstructed_balance_at_batch_start_cents: number;
  financial_account_status: string;
  transaction_entries_count: number;
}
