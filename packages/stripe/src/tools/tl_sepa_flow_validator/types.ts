import type { SepaFlowValidatorParams } from "./schema.js";

export type { SepaFlowValidatorParams };

export interface SetupIntentSummary {
  id: string;
  status: string;
  payment_method: string | null;
  customer: string;
  mandate: string | null;
  created: number;
}

export interface SetupIntentDetail extends SetupIntentSummary {
  payment_method_types: string[];
  last_setup_error: { code: string; message: string } | null;
}

export interface PaymentMethodDetail {
  id: string;
  type: string;
  customer: string;
  livemode: boolean;
  created: number;
  sepa_debit?: {
    bank_code: string;
    country: string;
    fingerprint: string;
    last4: string;
  };
}

export interface PaymentIntentItem {
  id: string;
  status: string;
  amount: number;
  currency: string;
  customer: string;
  payment_method: string | null;
  created: number;
}

export interface PmEnriched {
  setup_intent: SetupIntentDetail;
  payment_method_detail: PaymentMethodDetail | null;
  pm_type_valid: boolean;
  sepa_last4: string | null;
  pm_country: string | null;
}

export interface ValidationResult {
  is_valid: boolean;
  status_check: boolean;
  pm_type_check: boolean;
  mandate_check: boolean;
  off_session_check: boolean;
  issues: string[];
}
