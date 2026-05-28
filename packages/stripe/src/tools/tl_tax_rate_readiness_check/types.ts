import type { TaxRateReadinessCheckParams } from "./schema.js";

export type { TaxRateReadinessCheckParams };

export interface TaxRateItem {
  id: string;
  active: boolean;
  country: string;
  description: string;
  display_name: string;
  inclusive: boolean;
  jurisdiction: string;
  percentage: number;
  state: string | null;
  tax_type: string;
  created: number;
}

export interface TaxRateList {
  object: string;
  data: TaxRateItem[];
  has_more: boolean;
}

export interface TaxRateDetail extends TaxRateItem {
  metadata: Record<string, string> | null;
}

export interface TaxRegistrationItem {
  id: string;
  country: string;
  status: string;
  active_from: number;
  expires_at: number | null;
  country_options: Record<string, unknown>;
}

export interface TaxRegistrationList {
  object: string;
  data: TaxRegistrationItem[];
  has_more: boolean;
}

export interface CountrySpec {
  id: string;
  default_currency: string;
  supported_payment_currencies: string[];
  supported_payment_methods: string[];
  verification_fields: {
    company: { minimum: string[]; additional: string[] };
    individual: { minimum: string[]; additional: string[] };
  };
}

export interface RateTemplate {
  id: string;
  display_name: string;
  description: string;
  percentage: number;
  inclusive: boolean;
  tax_type: string;
  jurisdiction: string;
  country: string;
  state: string | null;
  metadata: Record<string, string> | null;
}

export interface CoverageStatus {
  covered: boolean;
  activeRegistration: TaxRegistrationItem | null;
  gaps: TaxRegistrationItem[];
  readinessLabel: "READY" | "NOT_READY" | "NO_REGISTRATION";
}
