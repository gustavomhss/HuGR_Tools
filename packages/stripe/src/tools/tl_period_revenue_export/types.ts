import type { PeriodRevenueExportParams } from "./schema.js";

export type { PeriodRevenueExportParams };

export interface StripeListResponse<T> {
  object: string;
  data: T[];
  has_more: boolean;
}

export interface TaxRateRef {
  id: string;
  percentage: number;
  display_name: string;
}

export interface InvoiceRecord {
  id: string;
  status: string;
  customer: string;
  amount_due: number;
  amount_paid: number;
  tax: number;
  currency: string;
  created: number;
  period_start: number;
  period_end: number;
  subscription: string | null;
  default_tax_rates: TaxRateRef[];
}

export interface CreditNoteRecord {
  id: string;
  invoice: string;
  customer: string;
  amount: number;
  currency: string;
  created: number;
  reason: string;
  status: string;
  type: string;
}

export interface InvoiceWithCredits extends InvoiceRecord {
  _creditNotes: CreditNoteRecord[];
}

export interface RevenueAggregate {
  currency: string;
  period_gross: number;
  period_credits: number;
  net_revenue: number;
  invoice_count: number;
  credit_note_count: number;
}

export interface TaxSettings {
  object: string;
  defaults: {
    tax_behavior: string;
    tax_code: string;
  };
  head_office: {
    address: {
      country: string;
      state: string;
    };
  };
  status: string;
}

export interface TaxRateDetail {
  id: string;
  object: string;
  active: boolean;
  country: string;
  display_name: string;
  inclusive: boolean;
  jurisdiction: string;
  percentage: number;
  state: string;
  tax_type: string;
}

export interface TaxEnrichedInvoice extends InvoiceWithCredits {
  tax_amount_cents: number;
  tax_rate_id: string | null;
  tax_rate_display_name: string | null;
  tax_rate_percentage: number | null;
  tax_type: string | null;
}

export interface TaxBreakdownRow {
  tax_rate_id: string;
  tax_rate_display_name: string | null;
  tax_rate_percentage: number | null;
  tax_type: string | null;
  invoice_count: number;
  total_taxable_amount: number;
  total_tax_collected: number;
}

export interface LedgerRow {
  id: string;
  customer: string;
  currency: string;
  amount_paid: number;
  net_invoice_amount: number;
  tax: number;
  created: string;
  status: string;
  subscription: string | null;
  credit_note_ids: string[];
}
