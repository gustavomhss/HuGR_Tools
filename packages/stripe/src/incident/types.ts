// Stripe object shapes read by the incident tools (subset of fields; all reads are GET-only).
// Shapes follow the Stripe API (events, subscriptions, invoices, charges, refunds, payment disputes, webhook endpoints).

export interface StripeList<T> {
  data: T[];
  has_more: boolean;
}

export interface ListResult<T> {
  data: T[];
  /** true when maxPages was hit while Stripe still had more. */
  truncated: boolean;
  pages: number;
}


export interface StripeEvent<O = Record<string, unknown>> {
  id: string;
  type: string;
  created: number;
  pending_webhooks: number;
  livemode: boolean;
  request?: { id: string | null; idempotency_key: string | null } | null;
  data: { object: O; previous_attributes?: Record<string, unknown> };
}

// ── Commonly used object shapes (subset of fields we read) ──

export interface StripePrice {
  id: string;
  unit_amount: number | null;
  currency: string;
  nickname?: string | null;
  product?: string | { id: string; name?: string } | null;
  recurring: { interval: "day" | "week" | "month" | "year"; interval_count: number } | null;
}

export interface StripeSubscription {
  id: string;
  customer: string;
  status: string;
  currency: string;
  canceled_at: number | null;
  ended_at: number | null;
  created: number;
  latest_invoice?: string | null;
  cancellation_details?: { reason: string | null; feedback?: string | null; comment?: string | null } | null;
  discount?: { coupon: { percent_off: number | null; amount_off: number | null; duration: string } } | null;
  discounts?: unknown[];
  items: { data: Array<{ id: string; quantity?: number; price: StripePrice }> };
}

export interface StripeInvoice {
  id: string;
  customer: string;
  subscription?: string | null;
  amount_due: number;
  currency: string;
  attempt_count: number;
  next_payment_attempt: number | null;
  status: string;
  created: number;
  billing_reason?: string | null;
  last_finalization_error?: { code?: string; decline_code?: string } | null;
}

export interface StripeCharge {
  id: string;
  amount: number;
  amount_refunded: number;
  currency: string;
  created: number;
  customer: string | null;
  status: "succeeded" | "pending" | "failed";
  paid: boolean;
  refunded: boolean;
  disputed: boolean;
  failure_code: string | null;
  failure_message?: string | null;
  invoice?: string | null;
  payment_intent: string | null;
  payment_method?: string | null;
  description?: string | null;
  metadata?: Record<string, string>;
  billing_details?: { email?: string | null } | null;
  outcome?: { network_status?: string | null; reason?: string | null; risk_level?: string | null; type?: string | null; seller_message?: string | null } | null;
  payment_method_details?: {
    type?: string;
    card?: { fingerprint?: string | null; brand?: string; last4?: string; checks?: { cvc_check?: string | null; address_postal_code_check?: string | null } | null; three_d_secure?: { result?: string | null } | null } | null;
  } | null;
}

export interface StripeRefund {
  id: string;
  amount: number;
  charge: string | null;
  currency: string;
  created: number;
  status: "pending" | "requires_action" | "succeeded" | "failed" | "canceled";
  reason: string | null;
  failure_reason?: string | null;
}

export interface StripeDispute {
  id: string;
  amount: number;
  currency: string;
  charge: string | StripeCharge;
  created: number;
  reason: string;
  status: "warning_needs_response" | "warning_under_review" | "warning_closed" | "needs_response" | "under_review" | "won" | "lost" | "charge_refunded" | "prevented";
  is_charge_refundable: boolean;
  evidence_details?: { due_by: number | null; has_evidence: boolean; past_due: boolean; submission_count: number } | null;
  balance_transactions?: Array<{ amount: number; fee: number }>;
}

export interface StripeWebhookEndpoint {
  id: string;
  url: string;
  status: "enabled" | "disabled";
  enabled_events: string[];
  api_version?: string | null;
  created: number;
}
