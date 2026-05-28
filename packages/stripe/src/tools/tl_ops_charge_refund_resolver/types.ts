import type { OpsChargeRefundResolverParams } from "./schema.js";

export type { OpsChargeRefundResolverParams };

// ─── Raw API response types ───────────────────────────────────────

export interface ChargeListResponse {
  data: RawCharge[];
  has_more: boolean;
}

export interface RawCharge {
  id: string;
  amount: number;
  currency: string;
  status: string;
  customer: string;
  created: number;
  refunded: boolean;
  amount_refunded: number;
  payment_intent: string;
  payment_method_details?: {
    type?: string;
    card?: {
      last4?: string;
      brand?: string;
    };
  };
  failure_code?: string | null;
  failure_message?: string | null;
}

export interface ChargeDetail {
  id: string;
  amount: number;
  currency: string;
  status: string;
  customer: string;
  created: number;
  refunded: boolean;
  amount_refunded: number;
  payment_intent: string;
  payment_method_details?: {
    type?: string;
    card?: {
      last4?: string;
      brand?: string;
      exp_month?: number;
      exp_year?: number;
    };
  };
  failure_code?: string | null;
  failure_message?: string | null;
  description?: string | null;
  metadata?: Record<string, unknown>;
}

export interface RefundListResponse {
  data: RawRefund[];
  has_more: boolean;
}

export interface RawRefund {
  id: string;
  amount: number;
  currency: string;
  status: string;
  charge: string;
  payment_intent: string;
  created: number;
  reason?: string | null;
  failure_reason?: string | null;
  failure_balance_transaction?: string | null;
}

// ─── Intermediate transformation types ────────────────────────────

export interface ChargeItem {
  id: string;
  amount: number;
  currency: string;
  status: string;
  created: number;
  refunded: boolean;
  amount_refunded: number;
  card_last4: string;
  card_brand: string;
  failure_code: string | null;
}

export interface DuplicateCandidate {
  charge_a_id: string;
  charge_b_id: string;
  amount: number;
  currency: string;
  time_delta_seconds: number;
  is_same_card: boolean;
  charge_a_refunded: boolean;
  charge_b_refunded: boolean;
}

export interface TargetCharge {
  id: string;
  amount: number;
  currency: string;
  status: string;
  created: number;
  created_iso: string;
  refunded: boolean;
  amount_refunded: number;
  payment_intent: string;
  card_last4: string | null;
  card_brand: string | null;
  card_exp_month: number | null;
  card_exp_year: number | null;
  failure_code: string | null;
  failure_message: string | null;
  description: string | null;
}

export interface RefundAnalysisItem {
  id: string;
  amount: number;
  currency: string;
  status: string;
  reason: string | null;
  failure_reason: string | null;
  created: number;
  age_days: number;
}

export interface RefundAnalysis {
  data: RefundAnalysisItem[];
  total_refunded_amount: number;
  pending_count: number;
  failed_count: number;
  succeeded_count: number;
  stuck_refunds: RefundAnalysisItem[];
}

export interface ResolutionContextDuplicate {
  mode: "duplicate_charge";
  verdict: string;
  recommended_action: string;
  duplicate_count: number;
  outstanding_amount: number;
}

export interface ResolutionContextRefundStuck {
  mode: "refund_stuck";
  recommended_action: string;
  outstanding_amount: number;
  stuck_count: number;
  failed_count: number;
}

export type ResolutionContext = ResolutionContextDuplicate | ResolutionContextRefundStuck;
