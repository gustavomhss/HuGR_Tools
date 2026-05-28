import type { InvoiceDisputeAnalyzerParams } from "./schema.js";

export type { InvoiceDisputeAnalyzerParams };

export interface LineItem {
  id: string;
  description: string;
  amount: number;
  quantity: number;
  price_id: string | null;
  unit_amount: number | null;
}

export interface DisputedInvoice {
  id: string;
  status: string;
  number: string;
  currency: string;
  amount_due: number;
  amount_paid: number;
  amount_remaining: number;
  total: number;
  subtotal: number;
  tax: number;
  created: number;
  due_date: number | null;
  period_start: number;
  period_end: number;
  subscription: string | null;
  hosted_invoice_url: string | null;
  line_items: LineItem[];
}

export interface DisputedInvoiceEnriched extends DisputedInvoice {
  customer_email: string | null;
  customer_name: string | null;
  customer_balance_cents: number | null;
  customer_currency: string | null;
  customer_lookup_failed: boolean;
}

export interface InvoiceListItem {
  id: string;
  status: string;
  amount_due: number;
  amount_paid: number;
  currency: string;
  created: number;
  due_date: number | null;
  period_start: number;
  period_end: number;
  subscription: string | null;
  number: string;
}

export interface CustomerProfile {
  id: string;
  email: string | null;
  name: string | null;
  created: number;
  currency: string | null;
  balance: number;
  metadata: Record<string, unknown>;
}

export interface CreditNoteItem {
  id: string;
  invoice: string;
  amount: number;
  currency: string;
  status: string;
  reason: string | null;
  created: number;
  memo: string | null;
}

export interface CreditNoteDetailResponse extends CreditNoteItem {
  lines: {
    data: Array<{
      id: string;
      type: string;
      description: string;
      amount: number;
      quantity: number;
    }>;
  };
}

export interface InvoiceApiResponse {
  id: string;
  status: string;
  customer: string;
  amount_due: number;
  amount_paid: number;
  amount_remaining: number;
  currency: string;
  created: number;
  due_date: number | null;
  period_start: number;
  period_end: number;
  subscription: string | null;
  number: string;
  hosted_invoice_url: string | null;
  subtotal: number;
  tax: number;
  total: number;
  lines: {
    data: Array<{
      id: string;
      description: string;
      amount: number;
      quantity: number;
      period: { start: number; end: number };
      price: { id: string; unit_amount: number; product: string } | null;
    }>;
  };
}

export interface InvoiceListApiResponse {
  data: InvoiceListItem[];
  has_more: boolean;
  url: string;
}

export interface CreditNoteListApiResponse {
  data: CreditNoteItem[];
  has_more: boolean;
}

export interface DisputeVerdict {
  duplicate_status: string;
  duplicate_invoice_ids: string[];
  credit_status: string;
  recommended_action: string;
}
