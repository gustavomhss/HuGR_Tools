import type { Payment3dsDiagnosisParams } from "./schema.js";

export type { Payment3dsDiagnosisParams };

// c1 response shape — PaymentIntent detail
export interface PaymentIntentDetail {
  id: string;
  status: string;
  amount: number;
  currency: string;
  customer: string | null;
  payment_method: string | null;
  next_action: {
    type: string;
    redirect_to_url?: {
      url: string;
      return_url: string;
    };
    use_stripe_sdk?: Record<string, unknown>;
  } | null;
  last_payment_error: {
    code: string;
    message: string;
    type: string;
    decline_code?: string;
  } | null;
  livemode: boolean;
  created: number;
  metadata: Record<string, unknown>;
}

// c2 response shape — PaymentIntent list
export interface PaymentIntentListResponse {
  data: Array<{
    id: string;
    status: string;
    amount: number;
    currency: string;
    created: number;
  }>;
  has_more: boolean;
}

// c3 response shape — PaymentMethod detail
export interface PaymentMethodDetail {
  id: string;
  type: string;
  card: {
    brand: string;
    country: string;
    last4: string;
    exp_month: number;
    exp_year: number;
    three_d_secure_usage: {
      supported: boolean;
    } | null;
  } | null;
  billing_details: {
    name: string | null;
  };
  livemode: boolean;
}

// t4 computed output
export interface RedirectAnalysis {
  auth_required: boolean;
  redirect_url: string | null;
  return_url: string | null;
  auth_method: string | null;
}

// t5 computed output
export interface TestCardGuidance {
  test_cards: Array<{ card_number: string; scenario: string }>;
  note: string;
}

// t2 transformed sibling row (internal)
export interface SiblingPiRow {
  id: string;
  amount: number;
  currency: string;
  created: number;
}
