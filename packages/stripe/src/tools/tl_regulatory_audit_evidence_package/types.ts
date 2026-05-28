import type { RegulatoryAuditEvidencePackageParams } from "./schema.js";

export type { RegulatoryAuditEvidencePackageParams };

export interface TaxRegistration {
  id: string;
  country: string;
  type: string;
  status: string;
  active_from: number;
  expires_at: number | null;
  liveness: string;
  created: number;
}

export interface TaxRegistrationDetail {
  id: string;
  country: string;
  type: string;
  status: string;
  active_from: number;
  expires_at: number | null;
  country_options: Record<string, unknown>;
  liveness: string;
  created: number;
}

export interface TaxRate {
  id: string;
  display_name: string;
  percentage: number;
  jurisdiction: string;
  country: string;
  active: boolean;
  inclusive: boolean;
  tax_type: string;
  created: number;
}

export interface TaxRateDetail {
  id: string;
  display_name: string;
  description: string;
  percentage: number;
  inclusive: boolean;
  tax_type: string;
  jurisdiction: string;
  country: string;
  effective_percentage: number;
  metadata: Record<string, unknown>;
  created: number;
}

export interface Customer {
  id: string;
  email: string;
  name: string;
  address: {
    country: string;
    city: string;
    line1: string;
    postal_code: string;
  } | null;
  tax_exempt: string;
  created: number;
}

export interface TaxId {
  id: string;
  type: string;
  value: string;
  customer: string;
  verification: {
    status: string;
    verified_address: string | null;
    verified_name: string | null;
  };
  created: number;
}

export interface CustomerVatId {
  customer_id: string;
  customer_email: string;
  vat_id_type: string;
  vat_id_value: string;
  verification_status: string;
}

export interface ListResponse<T> {
  data: T[];
  has_more: boolean;
}
