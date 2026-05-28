import type { PaymentFailureTriageParams } from "./schema.js";

export type { PaymentFailureTriageParams };

// ─── Stripe API response shapes ──────────────────────────────────

export interface StripeListResponse<T> {
  data: T[];
  has_more: boolean;
}

export interface ChargeItem {
  id: string;
  amount: number;
  currency: string;
  status: string;
  failure_code: string | null;
  failure_message: string | null;
  payment_intent: string | null;
  payment_method: string | null;
  created: number;
}

export interface PaymentIntentItem {
  id: string;
  status: string;
  amount: number;
  currency: string;
  payment_method: string | null;
  last_payment_error: {
    code: string | null;
    message: string | null;
    type: string | null;
  } | null;
  created: number;
}

export interface PaymentIntentDetail {
  id: string;
  status: string;
  amount: number;
  currency: string;
  payment_method: string | null;
  last_payment_error: {
    code: string | null;
    message: string | null;
    type: string | null;
    decline_code: string | null;
    charge: string | null;
  } | null;
  next_action: {
    type: string | null;
  } | null;
  created: number;
  metadata: Record<string, unknown>;
}

export interface PaymentMethodResponse {
  id: string;
  type: string;
  card?: {
    brand: string;
    last4: string;
    funding: string;
    country: string;
    exp_month: number;
    exp_year: number;
  };
  customer: string | null;
  livemode: boolean;
  created: number;
}

// ─── Transformation output types ─────────────────────────────────

export interface FailureCodeFrequency {
  failure_code: string;
  count: number;
  percentage: string;
}

export interface StuckPIByStatus {
  status: string;
  count: number;
}

export interface RepresentativePIDetail {
  id: string;
  status: string;
  amount: number;
  currency: string;
  payment_method: string | null;
  last_payment_error_code: string | null;
  last_payment_error_message: string | null;
  last_payment_error_decline_code: string | null;
  next_action_type: string | null;
}

export interface PaymentMethodDetail {
  id: string;
  type: string;
  card_brand: string | null;
  card_last4: string | null;
  card_funding: string | null;
  card_country: string | null;
  card_exp_month: number | null;
  card_exp_year: number | null;
  livemode: boolean;
}

export interface SummaryStats {
  total_charges: number;
  failed_charge_count: number;
  failed_charge_rate_pct: string;
  total_pis: number;
  stuck_pi_count: number;
  top_failure_code: string;
  top_failure_code_count: number;
  charges_has_more: boolean;
  pis_has_more: boolean;
}
