import type { BillingCostAnalysisParams } from "./schema.js";

export type { BillingCostAnalysisParams };

export interface BillingProfile {
  id: string;
  legacy_id: string;
  name: string;
  address: string;
  currency: string;
  last_updated: string;
  payment_info?: { type: string };
}

export interface UsageItem {
  product_name: string;
  type: string;
  unit: string;
  quantity: number;
  projected_cost: number;
  period: { started_on: string; ended_on: string };
}

export interface RawSubscription {
  id: string;
  product?: { name: string };
  component_values?: Array<{ name: string; value: number }>;
  rate_plan?: { id: string; name: string; currency: string; is_contract: boolean };
  state: string;
  price: number;
  currency: string;
}

export interface SubscriptionItem {
  id: string;
  product_name: string;
  rate_plan_name: string;
  state: string;
  price: number;
  currency: string;
}

export interface AccountProfile {
  id: string;
  name: string;
  type: string;
  created_on: string;
  settings?: {
    enforce_twofactor: boolean;
    use_account_custom_ns_by_default: boolean;
  };
}
