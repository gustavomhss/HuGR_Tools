import type { EntitlementRolloutVerifierParams } from "./schema.js";

export type { EntitlementRolloutVerifierParams };

export interface ProductData {
  id: string;
  name: string;
  active: boolean;
  description: string;
  created: number;
}

export interface FeatureMeta {
  id: string;
  name: string;
  lookup_key: string;
  active: boolean;
  created: number;
}

export interface SubscriptionItem {
  id: string;
  price: { id: string; product: string };
}

export interface SubscriptionData {
  id: string;
  customer: string;
  status: string;
  cancel_at_period_end: boolean;
  current_period_end: number;
  items: { data: SubscriptionItem[] };
}

export interface ActiveEntitlementData {
  id: string;
  customer: string;
  feature: { id: string; name: string; lookup_key: string };
}

export interface PropagationRow {
  subscription_id: string;
  customer_id: string;
  subscription_status: string;
  cancel_at_period_end: boolean;
  propagation_status: "PROPAGATED" | "NOT_PROPAGATED";
  gap_reason: string | null;
}

export interface SummaryStats {
  total_subscriptions: number;
  propagated_count: number;
  gap_count: number;
  propagation_rate: string;
  gap_breakdown: Record<string, number>;
}
