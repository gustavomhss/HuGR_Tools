import type { PaymentDeclineTriageParams } from "./schema.js";

export type { PaymentDeclineTriageParams };

export interface CustomerData {
  id: string;
  email: string;
  name: string;
  created: number;
}

export interface CustomerListResponse {
  data: CustomerData[];
  has_more: boolean;
}

export interface CheckoutSessionData {
  id: string;
  status: string;
  payment_status: string;
  customer: string;
  payment_intent: string | null;
  amount_total: number;
  currency: string;
  created: number;
  expires_at: number;
  url?: string;
}

export interface CheckoutSessionListResponse {
  data: CheckoutSessionData[];
  has_more: boolean;
}

export interface LastPaymentError {
  code: string;
  decline_code: string;
  message: string;
  type: string;
  param: string;
}

export interface PaymentIntentData {
  id: string;
  status: string;
  amount: number;
  currency: string;
  customer: string;
  payment_method: string | null;
  created: number;
  last_payment_error: LastPaymentError | null;
}

export interface DeclineSummary {
  payment_intent_id: string;
  pi_status: string;
  amount_cents: number;
  currency: string;
  error_code: string | null;
  decline_code: string | null;
  error_type: string | null;
  error_message: string | null;
  error_param: string | null;
  root_cause_category: string;
}
