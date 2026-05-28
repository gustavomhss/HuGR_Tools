import type { DailyRevenueReconciliationParams } from "./schema.js";

export type { DailyRevenueReconciliationParams };

export interface StripeListResponse<T> {
  object: string;
  data: T[];
  has_more: boolean;
}

export interface StripeCharge {
  id: string;
  amount: number;
  amount_captured: number | null;
  amount_refunded: number | null;
  currency: string;
  status: string;
  customer: string | null;
  payment_intent: string | null;
  created: number;
  failure_code: string | null;
}

export interface StripeRefund {
  id: string;
  amount: number;
  currency: string;
  charge: string | null;
  payment_intent: string | null;
  status: string;
  reason: string | null;
  created: number;
}

export interface StripePaymentAttemptRecord {
  id: string;
  amount_requested: number | null;
  currency: string | null;
  payment_record: string | null;
  outcome?: { type: string };
  created: number;
}

export interface ChargeItem {
  id: string;
  amount: number;
  currency: string;
  payment_intent: string | null;
}

export interface RefundItem {
  id: string;
  amount: number;
  currency: string;
}

export interface PaymentAttemptItem {
  id: string;
  amount: number;
  currency: string;
  payment_record_id: string | null;
  outcome_type: string;
  created: number;
}

export interface NetRevenueEntry {
  currency: string;
  gross_amount: number;
  total_refunded: number;
  net_revenue: number;
  charge_count: number;
  refund_count: number;
}

export interface GapRecord {
  id: string;
  amount: number;
  currency: string;
  outcome_type: string;
  created: number;
}
