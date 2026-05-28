import type { FailedPaymentRecoveryParams } from "./schema.js";

export type { FailedPaymentRecoveryParams };

export interface InvoiceData {
  id: string;
  status: string;
  amount_due: number;
  amount_remaining: number;
  currency: string;
  customer: string;
  subscription: string;
  due_date: string;
  last_payment_error: {
    code: string;
    message: string;
    type: string;
    decline_code: string;
  } | null;
  attempt_count: number;
  next_payment_attempt: string | null;
  collection_method: string;
}

export interface SubscriptionData {
  id: string;
  status: string;
  customer: string;
  default_payment_method: string | null;
  current_period_end: string;
  current_period_start: string;
  cancel_at_period_end: boolean;
  days_until_due: number | null;
  collection_method: string;
  items: Array<{
    id: string;
    price: {
      id: string;
      unit_amount: number;
      currency: string;
      recurring: { interval: string; interval_count: number };
    };
  }>;
}

export interface PaymentMethodData {
  id: string;
  type: string;
  livemode: boolean;
  created: string;
  card: {
    brand: string;
    last4: string;
    exp_month: number;
    exp_year: number;
    funding: string;
    checks: {
      cvc_check: string | null;
      address_line1_check: string | null;
      address_postal_code_check: string | null;
    };
  } | null;
  billing_details: {
    name: string | null;
    email: string | null;
    address: { city: string | null; country: string | null; postal_code: string | null };
  };
}

export interface CreditBalanceData {
  availableCreditDecimal: number;
  ledgerCreditDecimal: number;
}

export type RecoveryViability = "FULL_CREDIT_COVER" | "PARTIAL_CREDIT_COVER" | "NO_CREDIT";
export type DunningPosition = "FINAL_ATTEMPT" | "ADVANCED_DUNNING" | "EARLY_DUNNING";

export interface RecoveryAnalysis {
  recoveryViability: RecoveryViability;
  dunningPosition: DunningPosition;
  creditSurplus: number;
  nextRetryDate: string | null;
}

export interface CreditTransaction {
  id: string;
  created: string;
  type: string;
  amount: number;
  currency: string;
  ending_balance: number;
}
