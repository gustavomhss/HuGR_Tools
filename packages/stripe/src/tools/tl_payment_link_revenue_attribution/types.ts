import type { PaymentLinkRevenueAttributionParams } from "./schema.js";

export type { PaymentLinkRevenueAttributionParams };

export interface PaymentLinkData {
  id: string;
  active: boolean;
  url: string;
  currency: string;
  metadata: Record<string, unknown>;
}

export interface CheckoutSessionData {
  id: string;
  status: string;
  amount_total: number | null;
  currency: string;
  payment_link: string | null;
  customer: string | null;
  created: number;
}

export interface AttributedRowBase {
  link_id: string;
  url: string;
  session_count: number;
  revenue_total_cents: number;
  currency: string;
}

export interface AttributedRow extends AttributedRowBase {
  share_pct: number;
}

export interface DirectSummary {
  direct_session_count: number;
  direct_revenue_total_cents: number;
  currency: string;
}
