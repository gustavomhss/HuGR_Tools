import type { QuarterlyTaxReconciliationParams } from "./schema.js";

export type { QuarterlyTaxReconciliationParams };

// ─── API response shapes ─────────────────────────────────────────

export interface TaxRegistration {
  id: string;
  country: string;
  state: string | null;
  status: string;
  active_from: number;
  expires_at: number | null;
  created: number;
}

export interface TaxRate {
  id: string;
  display_name: string;
  percentage: number;
  country: string | null;
  state: string | null;
  jurisdiction: string | null;
  inclusive: boolean;
  active: boolean;
  created: number;
}

export interface InvoiceTaxAmount {
  amount: number;
  inclusive: boolean;
  tax_rate: string;
}

export interface InvoiceCustomerTaxId {
  type: string;
  value: string;
}

export interface Invoice {
  id: string;
  customer: string;
  status: string;
  currency: string;
  tax: number;
  amount_due: number;
  amount_paid: number;
  created: number;
  total_tax_amounts: InvoiceTaxAmount[];
  customer_tax_ids: InvoiceCustomerTaxId[];
}

export interface CustomerTaxId {
  id: string;
  type: string;
  value: string;
  verification: { status: string };
}

export interface Customer {
  id: string;
  email: string | null;
  name: string | null;
  address: { country: string | null } | null;
  tax_ids: { data: CustomerTaxId[] } | null;
  created: number;
}

export interface ExchangeRateResponse {
  id: string;
  rates: Record<string, number>;
}

// ─── Intermediate transformation types ──────────────────────────

export interface InvoiceTaxLine {
  invoice_id: string;
  customer_id: string;
  currency: string;
  tax_amount_cents: number;
  tax_rate_id: string | null;
  inclusive: boolean;
  invoice_created: number;
  invoice_customer_tax_ids: InvoiceCustomerTaxId[];
}

export interface EnrichedTaxLine extends InvoiceTaxLine {
  tax_rate_country: string | null;
  tax_rate_percentage: number | null;
  tax_rate_display_name: string | null;
  customer_email: string | null;
  customer_name: string | null;
  customer_address_country: string | null;
  customer_vat_ids: CustomerTaxId[];
  primary_vat_id: string | null;
  jurisdiction_country: string;
}

export interface NormalizedTaxLine extends EnrichedTaxLine {
  tax_amount_decimal: number;
  tax_amount_reporting_cents: number | null;
  tax_amount_reporting_decimal: number | null;
  currency_conversion_unavailable: boolean;
}

// ─── Aggregation and report types ───────────────────────────────

export interface JurisdictionSummary {
  jurisdiction_country: string;
  total_tax_local_by_currency: Record<string, number>;
  total_tax_reporting_cents: number | null;
  invoice_count: number;
  customer_count: number;
  vat_id_list: string[];
  has_conversion_gap: boolean;
  customers_missing_vat_id_count: number;
}

export interface MatchedEntry {
  registration_id: string;
  country: string;
  registration_status: "MATCHED";
  summary: JurisdictionSummary;
}

export interface NoInvoicesEntry {
  registration_id: string;
  country: string;
  registration_status: "NO_INVOICES_FOUND";
  total_tax_reporting_cents: number;
  invoice_count: number;
}

export interface UnregisteredEntry {
  country: string;
  registration_status: "UNREGISTERED";
  summary: JurisdictionSummary;
  action_required: string;
}

export interface ReconciliationReport {
  matched: MatchedEntry[];
  no_invoices: NoInvoicesEntry[];
  unregistered: UnregisteredEntry[];
  total_tax_all_jurisdictions_reporting_cents: number;
  invoice_count_total: number;
  customer_count_total: number;
  jurisdiction_count: number;
  vat_ids_missing_count: number;
  exchange_rate_snapshot: Record<string, number>;
}
