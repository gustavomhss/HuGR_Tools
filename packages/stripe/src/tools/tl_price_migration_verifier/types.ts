import type { PriceMigrationVerifierParams } from "./schema.js";

export type { PriceMigrationVerifierParams };

// ─── API response types ────────────────────────────────────────────

export interface SubscriptionPrice {
  id: string;
  unit_amount: number;
  currency: string;
}

export interface SubscriptionItemData {
  id: string;
  price: SubscriptionPrice;
}

export interface Subscription {
  id: string;
  status: string;
  customer: string;
  current_period_end: number;
  items?: { data: SubscriptionItemData[] };
  created: number;
}

export interface Price {
  id: string;
  unit_amount: number;
  currency: string;
  type: string;
  active: boolean;
  product: string;
  recurring?: { interval: string; interval_count: number };
  nickname: string | null;
}

export interface InvoiceLinePrice {
  id: string;
  unit_amount: number;
}

export interface InvoiceLine {
  id: string;
  price: InvoiceLinePrice | null;
  quantity: number;
  amount: number;
}

export interface Invoice {
  id: string;
  subscription: string;
  customer: string;
  amount_due: number;
  currency: string;
  status: string;
  lines: { data: InvoiceLine[] };
  created: number;
}

// ─── Transformation output types ──────────────────────────────────

export interface MigratedSubscription {
  id: string;
  customer: string;
  status: string;
  current_period_end: number;
  price_id: string;
  created: number;
}

export interface ExceptionSubscription {
  id: string;
  customer: string;
  status: string;
  current_period_end: number;
  created: number;
}

export interface MigrationSummary {
  total_migrated: number;
  total_exceptions: number;
  total_inspected: number;
  success_rate: string;
  old_price_id: string;
  new_price_id: string;
  has_more_migrated: boolean;
  has_more_exceptions: boolean;
}

export interface SampleInvoiceLineItem {
  price_id: string | null;
  quantity: number;
  amount: number;
}

export interface SampleInvoice {
  id: string;
  subscription: string;
  customer: string;
  amount_due: number;
  currency: string;
  status: string;
  line_items: SampleInvoiceLineItem[];
  created: number;
}

export interface InvoiceVerification {
  invoice_id: string;
  subscription: string;
  amount_due: number;
  expected_amount: number | null;
  currency: string;
  status: string;
  price_match: boolean | string;
}
