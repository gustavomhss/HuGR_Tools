import type { PromotionCodeVerifierParams } from "./schema.js";

export type { PromotionCodeVerifierParams };

// ─── API response shapes ─────────────────────────────────────────

export interface CouponResponse {
  id: string;
  object: string;
  name: string | null;
  valid: boolean;
  amount_off: number | null;
  percent_off: number | null;
  currency: string | null;
  duration: string;
  duration_in_months: number | null;
  max_redemptions: number | null;
  times_redeemed: number;
  redeem_by: number | null;
  applies_to: { products: string[] };
  metadata: Record<string, string>;
  created: number;
  livemode: boolean;
}

export interface CouponListItem {
  id: string;
  name: string;
  valid: boolean;
  amount_off: number | null;
  percent_off: number | null;
  duration: string;
  times_redeemed: number;
  max_redemptions: number | null;
  created: number;
}

export interface PromotionCode {
  id: string;
  object: string;
  code: string;
  active: boolean;
  coupon: { id: string };
  expires_at: number | null;
  max_redemptions: number | null;
  times_redeemed: number;
  restrictions: {
    first_time_transaction: boolean;
    minimum_amount: number | null;
    minimum_amount_currency: string | null;
  };
  created: number;
  livemode: boolean;
}

export interface SubscriptionResponse {
  id: string;
  object: string;
  status: string;
  customer: string;
  discount: {
    coupon: {
      id: string;
      name: string | null;
      percent_off: number | null;
      amount_off: number | null;
    };
    promotion_code: string | null;
    start: number;
    end: number | null;
  } | null;
  current_period_end: number;
  created: number;
}

export interface StripeListResponse<T> {
  object: string;
  data: T[];
  has_more: boolean;
}

// ─── Transformation output types ─────────────────────────────────

export interface CouponConfig {
  id: string;
  name: string | null;
  valid: boolean;
  amount_off: number | null;
  percent_off: number | null;
  currency: string | null;
  duration: string;
  duration_in_months: number | null;
  max_redemptions: number | null;
  times_redeemed: number;
  redeem_by: number | null;
  applies_to: { products: string[] };
  livemode: boolean;
  created: number;
  discount_description: string;
  is_expired: boolean;
  redemptions_remaining: number | null;
}

export interface CodesPartitioned {
  active_count: number;
  total_codes: number;
}

export interface CodeSummary {
  code: string;
  active: boolean;
  times_redeemed: number;
  redemptions_remaining: number | null;
  expires_at: string;
  first_time_only: boolean;
  minimum_amount: string | null;
}

export interface SubscriptionDiscountCheck {
  skipped: boolean;
  reason?: string;
  subscription_id?: string;
  subscription_status?: string | null;
  has_discount?: boolean;
  applied_coupon_id?: string | null;
  applied_coupon_name?: string | null;
  discount_matches_target?: boolean;
  discount_end?: string | null;
  error?: string;
}

export interface ReadinessVerdict {
  coupon_valid: boolean;
  has_active_codes: boolean;
  discount_verified: "PASS" | "FAIL" | "SKIPPED";
  overall_ready: boolean;
  issues: string[];
}

// ─── Table row type ───────────────────────────────────────────────

export interface PromotionCodeStatusRow {
  code: string;
  active: boolean;
  times_redeemed: number;
  redemptions_remaining: number | null;
  expires_at: string;
  first_time_only: boolean;
  minimum_amount: string | null;
}
