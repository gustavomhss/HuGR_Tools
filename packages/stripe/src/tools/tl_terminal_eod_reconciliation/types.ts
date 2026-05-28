import type { TerminalEodReconciliationParams } from "./schema.js";

export type { TerminalEodReconciliationParams };

export interface StripeListResponse<T> {
  object: string;
  data: T[];
  has_more: boolean;
}

export interface TerminalReader {
  id: string;
  label: string;
  status: string;
  device_type: string;
  location: string;
  serial_number: string;
  last_seen_at: number;
}

export interface PaymentIntentRecord {
  id: string;
  amount: number;
  currency: string;
  status: string;
  created: number;
  payment_method: string | null;
  latest_charge: string | null;
  capture_method: string;
}

export interface CardPresentDetails {
  brand: string;
  last4: string;
  reader: string;
}

export interface ChargeRecord {
  id: string;
  amount: number;
  amount_captured: number;
  currency: string;
  status: string;
  payment_intent: string | null;
  created: number;
  captured: boolean;
  refunded: boolean;
  payment_method_details: {
    type: string;
    card_present?: CardPresentDetails;
  };
}

export interface EnrichedCharge extends ChargeRecord {
  payment_intent_status: string | null;
  orphan_charge: boolean;
}

export interface DiscrepancyResult {
  discrepancy_cents: number;
  discrepancy_status: "MATCH" | "OVER_REGISTER" | "OVER_STRIPE";
  stripe_total_cents: number;
  register_total: number;
}
