import type { JurisdictionComplianceAssessmentParams } from "./schema.js";

export type { JurisdictionComplianceAssessmentParams };

export interface TaxRegistration {
  id: string;
  country: string;
  status: string;
  active_from: number;
  expires_at: number | null;
  created: number;
}

export interface RegistrationsResponse {
  data: TaxRegistration[];
  has_more: boolean;
}

export interface CountrySpec {
  id: string;
  default_currency: string;
  supported_payment_currencies: string[];
  supported_payment_methods: string[];
  supported_transfer_countries: string[];
  verification_fields?: {
    individual?: { minimum: string[]; additional: string[] };
    company?: { minimum: string[]; additional: string[] };
  };
}

export interface TaxRate {
  id: string;
  display_name: string;
  percentage: number;
  inclusive: boolean;
  country: string;
  state: string | null;
  active: boolean;
  description: string;
  tax_type: string;
}

export interface TaxRatesResponse {
  data: TaxRate[];
  has_more: boolean;
}

export interface CustomerRecord {
  id: string;
  name: string;
  email: string;
  address: {
    country: string;
    city: string;
    state: string;
  };
  tax_exempt: string;
  currency: string;
}

export interface CustomersResponse {
  data: CustomerRecord[];
  total_count: number;
  has_more: boolean;
}

export interface TaxId {
  id: string;
  type: string;
  value: string;
  status: string;
  country: string;
  created: number;
}

export interface TaxIdsResponse {
  data: TaxId[];
  has_more: boolean;
}

export interface CustomerExposure {
  totalCount: number | null;
  uniqueCities: string[];
  taxExemptCount: number;
}
