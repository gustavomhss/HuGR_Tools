import type { QuoteAcceptanceVerifierParams } from "./schema.js";

export type { QuoteAcceptanceVerifierParams };

// ─── Raw API response types ───────────────────────────────────────

export interface QuoteResponse {
  id: string;
  object: string;
  status: string;
  customer: string;
  subscription: string | null;
  amount_total: number;
  currency: string;
  expires_at: number;
  collection_method: string;
  discount: { coupon: { id: string } } | null;
  automatic_tax: { enabled: boolean; status: string | null };
}

export interface LineItemPrice {
  id: string;
  unit_amount: number | null;
  currency: string;
  recurring: { interval: string; interval_count: number } | null;
}

export interface LineItemData {
  id: string;
  description: string | null;
  quantity: number | null;
  amount_total: number;
  price: LineItemPrice;
}

export interface LineItemsResponse {
  data: LineItemData[];
  has_more: boolean;
}

export interface CustomerResponse {
  id: string;
  name: string | null;
  email: string | null;
  delinquent: boolean;
  invoice_settings: { default_payment_method: string | null };
  default_source: string | null;
  balance: number;
}

export interface SubscriptionResponse {
  id: string;
  status: string;
  current_period_start: number;
  current_period_end: number;
  default_payment_method: string | null;
  items: {
    data: Array<{
      id: string;
      quantity: number;
      price: { id: string; unit_amount: number | null; currency: string };
    }>;
  };
}

// ─── Transformed / derived types ─────────────────────────────────

export interface QuoteSummary {
  id: string;
  status: string;
  customer: string;
  subscription: string | null;
  amount_total: number;
  currency: string;
  expires_at: number;
  collection_method: string;
  automatic_tax_enabled: boolean;
  discount_coupon_id: string | null;
}

export interface LineItem {
  id: string;
  description: string;
  price_id: string;
  unit_amount: number;
  currency: string;
  quantity: number;
  amount_total: number;
  billing_interval: string;
}

export interface CustomerInfo {
  id: string;
  name: string;
  email: string;
  delinquent: boolean;
  default_payment_method: string | null;
  default_source: string | null;
  payment_method_valid: boolean;
  balance: number;
}

export interface SubscriptionInfo {
  id: string;
  status: string;
  current_period_start: string;
  current_period_end: string;
  default_payment_method: string | null;
  item_count: number;
}
