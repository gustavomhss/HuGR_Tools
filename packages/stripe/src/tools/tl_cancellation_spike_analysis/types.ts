import type { CancellationSpikeAnalysisParams } from "./schema.js";

export type { CancellationSpikeAnalysisParams };

export interface SubscriptionPrice {
  id: string;
  unit_amount: number;
  currency: string;
  nickname: string | null;
  recurring: { interval: string; interval_count: number };
}

export interface SubscriptionItem {
  id: string;
  customer: string;
  status: string;
  cancellation_details: { reason: string | null; comment: string | null } | null;
  cancel_at_period_end: boolean;
  ended_at: number | null;
  created: number;
  items: { data: Array<{ price: SubscriptionPrice }> };
}

export interface CustomerItem {
  id: string;
  email: string | null;
  name: string | null;
  created: number;
  metadata: Record<string, unknown>;
  description: string | null;
}

export interface EnrichedCancellation {
  id: string;
  customer: string;
  cancellation_details: { reason: string | null; comment: string | null } | null;
  cancel_at_period_end: boolean;
  ended_at: number | null;
  created: number;
  price_id: string;
  unit_amount: number;
  currency: string;
  nickname: string | null;
  interval: string;
  churn_type: "VOLUNTARY" | "INVOLUNTARY" | "UNKNOWN";
  customer_email: string | null;
  customer_name: string | null;
  customer_created: number | null;
}

export interface ReasonBreakdownRow {
  reason_code: string;
  churn_type: string;
  count: number;
  mrr_impact_cents: number;
}

export interface MrrSummary {
  total_cancellations: number;
  voluntary_count: number;
  involuntary_count: number;
  unknown_count: number;
  total_mrr_impact_cents: number;
  voluntary_mrr_cents: number;
  involuntary_mrr_cents: number;
  currency: string;
  has_more: boolean;
}
