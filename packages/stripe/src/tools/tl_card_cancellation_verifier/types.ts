import type { CardCancellationVerifierParams } from "./schema.js";

export type { CardCancellationVerifierParams };

export interface IssuingCardItem {
  id: string;
  last4: string;
  status: string;
  type: string;
  cardholder: string;
  exp_month: number;
  exp_year: number;
  created: number;
  cancellation_reason: string | null;
  spending_controls: { spending_limits: unknown[] };
}

export interface IssuingCardDetail {
  id: string;
  last4: string;
  status: string;
  type: string;
  brand: string;
  currency: string;
  cardholder: string;
  exp_month: number;
  exp_year: number;
  created: number;
  cancellation_reason: string | null;
  spending_controls: {
    spending_limits: unknown[];
    allowed_categories: unknown[];
    blocked_categories: unknown[];
  };
  metadata: Record<string, unknown>;
}

export interface MerchantData {
  name: string;
  category: string;
  city: string;
  country: string;
}

export interface IssuingAuthItem {
  id: string;
  status: string;
  amount: number;
  currency: string;
  card: string;
  created: number;
  approved: boolean;
  merchant_data: MerchantData;
}

export interface IssuingCardListResponse {
  data: IssuingCardItem[];
  has_more: boolean;
}

export interface IssuingAuthListResponse {
  data: IssuingAuthItem[];
  has_more: boolean;
}

export interface SummaryMetrics {
  pending_count: number;
  pending_total_cents: number;
  cardholder_total_cards: number;
  card_status_confirmed_canceled: boolean;
  has_pending_risk: boolean;
  compliance_status: "CLEARED" | "PENDING_RISK" | "NOT_CANCELED";
}
