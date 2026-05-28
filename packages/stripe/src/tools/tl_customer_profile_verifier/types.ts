import type { CustomerProfileVerifierParams } from "./schema.js";

export type { CustomerProfileVerifierParams };

export interface CustomerAddress {
  city: string | null;
  country: string | null;
  line1: string | null;
  line2: string | null;
  postal_code: string | null;
  state: string | null;
}

export interface CustomerShipping {
  address: CustomerAddress | null;
  name: string | null;
  phone: string | null;
}

export interface CustomerListItem {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  description: string | null;
  created: number;
  currency: string | null;
  balance: number;
  address: CustomerAddress | null;
  shipping: CustomerShipping | null;
  default_source: string | null;
  tax_exempt: string | null;
  delinquent: boolean;
  metadata: Record<string, unknown>;
}

export interface CustomerListResponse {
  data: CustomerListItem[];
  has_more: boolean;
}

export interface InvoiceSettings {
  custom_fields: unknown[] | null;
  default_payment_method: string | null;
  footer: string | null;
}

export interface CustomerRecord {
  id: string;
  email: string;
  name: string | null;
  phone: string | null;
  description: string | null;
  created: number;
  currency: string | null;
  balance: number;
  address: CustomerAddress | null;
  shipping: CustomerShipping | null;
  default_source: string | null;
  invoice_prefix: string | null;
  invoice_settings: InvoiceSettings | null;
  tax_exempt: string | null;
  delinquent: boolean;
  livemode: boolean;
  metadata: Record<string, unknown>;
}
