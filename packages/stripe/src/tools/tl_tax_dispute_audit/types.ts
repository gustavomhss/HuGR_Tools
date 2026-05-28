import type { TaxDisputeAuditParams } from "./schema.js";

export type { TaxDisputeAuditParams };

export interface InvoiceResponse {
  id: string;
  status: string;
  customer: string;
  amount_due: number;
  amount_paid: number;
  total: number;
  tax: number;
  currency: string;
  total_tax_amounts: Array<{ amount: number; inclusive: boolean; tax_rate: string }>;
  automatic_tax: { enabled: boolean; status: string };
  created: number;
  due_date: number | null;
  subscription: string | null;
}

export interface TaxTransactionResponse {
  id: string;
  currency: string;
  customer: string;
  reference: string;
  tax_date: number;
  type: string;
  reversal: { original_transaction: string } | null;
  amount_total: number;
}

export interface TaxLineItem {
  id: string;
  amount: number;
  amount_tax: number;
  description: string;
  quantity: number;
  reference: string;
  tax_behavior: string;
  tax_code: string;
  type: string;
}

export interface CustomerResponse {
  id: string;
  name: string;
  email: string;
  tax_exempt: string;
  currency: string;
  created: number;
}

export interface TaxId {
  id: string;
  type: string;
  value: string;
  country: string;
  created: number;
  verification: {
    status: string;
    verified_address: string | null;
    verified_name: string | null;
  };
}

export interface ReverseChargeAssessment {
  eligible: boolean;
  vat_ids_at_invoice_time: TaxId[];
  vat_ids_registered_after: TaxId[];
  active_vat_id: TaxId | null;
  customer_tax_exempt_status: string;
}
