import type { AuthorizationPatternAnalysisParams } from "./schema.js";

export type { AuthorizationPatternAnalysisParams };

// ─── Stripe API response shapes ──────────────────────────────────

export interface StripeListResponse<T> {
  data: T[];
  has_more: boolean;
}

export interface IssuingAuthorization {
  id: string;
  amount: number;
  approved: boolean;
  currency: string;
  card: string | { id: string };
  cardholder: string | { id: string };
  created: number;
  status: string;
  merchant_data: {
    category: string;
    category_code: string;
    city: string;
    country: string;
    name: string;
  };
  request_history?: Array<{
    approved: boolean;
    amount: number;
    reason: string | null;
    created: number;
  }>;
}

export interface IssuingCard {
  id: string;
  status: string;
  type: string;
  last4: string;
  cardholder: {
    id: string;
    name: string;
    email: string;
  };
  spending_controls: {
    spending_limits: Array<{
      amount: number;
      interval: string;
      categories: string[];
    }>;
    allowed_categories: string[];
    blocked_categories?: string[];
  };
}

// ─── Internal enriched / computed types ──────────────────────────

export interface EnrichedAuthorization {
  id: string;
  amount: number;
  approved: boolean;
  currency: string;
  card: string;
  cardholder: string;
  created: number;
  status: string;
  merchant_data: {
    category: string;
    category_code: string;
    city: string;
    country: string;
    name: string;
  };
  request_history: Array<{
    approved: boolean;
    amount: number;
    reason: string | null;
    created: number;
  }>;
  card_meta: IssuingCard | null;
}

export interface SpendGroup {
  category: string;
  category_code: string;
  total_amount: number;
  transaction_count: number;
  distinct_cards: string[];
}

export interface DeclineGroup {
  reason_code: string;
  total_amount: number;
  decline_count: number;
  affected_cards: string[];
}

export interface SummaryMetrics {
  total_authorizations: number;
  total_amount_cents: number;
  total_declined: number;
  overall_decline_rate_pct: string;
  top_mcc?: string;
  top_decline_reason?: string;
}

export interface TopCardDetail {
  id: string;
  last4: string;
  type: string;
  cardholder_name: string;
  spending_limits: Array<{ amount: number; interval: string; categories: string[] }>;
  allowed_categories: string[];
  blocked_categories: string[];
}
