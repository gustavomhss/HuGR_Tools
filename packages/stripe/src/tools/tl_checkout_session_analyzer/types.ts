import type { CheckoutSessionAnalyzerParams } from "./schema.js";

export type { CheckoutSessionAnalyzerParams };

// ─── Stripe API response shapes ──────────────────────────────────

export interface StripeListResponse<T> {
  data: T[];
  has_more: boolean;
}

export interface CheckoutSession {
  id: string;
  status: string;
  customer: string | null;
  created: number;
  expires_at?: number;
  amount_total: number;
  currency: string;
  payment_intent?: string | null;
}

export interface Customer {
  id: string;
  email: string;
  name: string;
  created: number;
}

// ─── Enriched / computed shapes ──────────────────────────────────

export interface EnrichedSession extends CheckoutSession {
  customer_email: string | null;
  customer_name: string;
  customer_is_new: boolean;
}

export interface CustomerGroup {
  email: string;
  customer_id: string;
  session_count: number;
  first_created: number;
  last_created: number;
  is_complaint: boolean;
}

export interface SpikeStats {
  expired_count: number;
  completed_count: number;
  total_count: number;
  expiry_rate_pct: number;
  customer_groups: CustomerGroup[];
  complaint_match_count: number | null;
}

export interface ConversionStats {
  total: number;
  complete_count: number;
  expired_count: number;
  open_count: number;
  conversion_rate_pct: number;
  new_total: number;
  new_complete: number;
  new_expired: number;
  new_open: number;
  new_conversion_rate_pct: number;
  returning_total: number;
  returning_complete: number;
  returning_expired: number;
  returning_open: number;
  returning_conversion_rate_pct: number;
}
