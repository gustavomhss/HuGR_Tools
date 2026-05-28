import type { PaymentCardAttributionParams } from "./schema.js";

export type { PaymentCardAttributionParams };

// ─── API response types ───────────────────────────────────────

export interface ChargeListItem {
  id: string;
  amount: number;
  currency: string;
  status: string;
  created: number;
  payment_method: string;
  customer: string;
}

export interface ChargeListResponse {
  data: ChargeListItem[];
  has_more: boolean;
}

export interface ChargeDetailCard {
  brand: string;
  last4: string;
  exp_month: number;
  exp_year: number;
  fingerprint: string;
}

export interface ChargeDetailResponse {
  id: string;
  amount: number;
  currency: string;
  status: string;
  created: number;
  payment_method: string;
  customer: string;
  payment_method_details: {
    card: ChargeDetailCard;
  };
}

export interface PaymentMethodCard {
  brand: string;
  last4: string;
  exp_month: number;
  exp_year: number;
  fingerprint: string;
}

export interface PaymentMethodItem {
  id: string;
  type: string;
  created: number;
  customer: string;
  card: PaymentMethodCard;
}

export interface PaymentMethodListResponse {
  data: PaymentMethodItem[];
  has_more: boolean;
}

// ─── Computation types ─────────────────────────────────────────

export interface ChargeCore {
  id: string;
  created: number;
  amount: number;
  currency: string;
  status: string;
  payment_method: string;
}

export interface TimelineVerdict {
  verdict: string;
  charge_ts: number;
  card_attached_ts: number;
  delta_seconds: number;
  newer_cards_at_charge_time: number;
  card_update_timestamp: number | null;
}

export interface ContextCharge {
  id: string;
  amount: number;
  currency: string;
  status: string;
  created: number;
  payment_method: string;
  is_disputed: boolean;
}
