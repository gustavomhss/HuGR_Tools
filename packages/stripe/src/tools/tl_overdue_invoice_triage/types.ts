import type { OverdueInvoiceTriageParams } from "./schema.js";

export type { OverdueInvoiceTriageParams };

export type DunningPosition = "not_attempted" | "in_dunning" | "dunning_exhausted";
export type SubscriptionHealth = "healthy" | "at_risk" | "churned" | "no_subscription";
export type CustomerValue = "high" | "medium" | "low";

export interface InvoiceRaw {
  id: string;
  status: string;
  amount_due: number;
  currency: string;
  due_date: number | null;
  customer: string;
  subscription: string | null;
  collection_method: string;
  attempt_count: number;
  next_payment_attempt: number | null;
  number: string;
  created: number;
}

export interface SubscriptionPriceItem {
  price: {
    id: string;
    unit_amount: number;
    currency: string;
    recurring: { interval: string };
  };
}

export interface SubscriptionData {
  id: string;
  status: string;
  customer: string;
  cancel_at_period_end: boolean;
  current_period_end: number;
  items: { data: SubscriptionPriceItem[] };
}

export interface CustomerData {
  id: string;
  name: string;
  email: string;
  balance: number;
  currency: string;
  created: number;
  metadata: Record<string, unknown>;
}

export interface EnrichedInvoice {
  id: string;
  status: string;
  amount_due: number;
  currency: string;
  due_date: number | null;
  customer_id: string;
  subscription_id: string | null;
  collection_method: string;
  attempt_count: number;
  next_payment_attempt: number | null;
  number: string;
  created: number;
  subscription: SubscriptionData | null;
  customer: CustomerData | null;
}

export interface ScoredInvoice extends EnrichedInvoice {
  dunning_position: DunningPosition;
  subscription_health: SubscriptionHealth;
  customer_value: CustomerValue;
}

export interface ActionBuckets {
  ESCALATE: ScoredInvoice[];
  RETRY: ScoredInvoice[];
  WRITE_OFF_CANDIDATE: ScoredInvoice[];
}

export interface TriageSummary {
  total_overdue_count: number;
  total_overdue_amount_cents: number;
  total_overdue_amount: string;
  escalate_count: number;
  escalate_amount_cents: number;
  escalate_amount: string;
  retry_count: number;
  retry_amount_cents: number;
  retry_amount: string;
  write_off_count: number;
  write_off_amount_cents: number;
  write_off_amount: string;
}
