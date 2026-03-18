import type { MonetizationHealthCheckParams } from "./schema.js";

export type { MonetizationHealthCheckParams };

// ─── API response shapes ──────────────────────────────────────────

export interface ZoneEligibilityItem {
  zone_id: string;
  can_be_enabled: boolean;
  reason: string;
}

export interface StripeApiResult {
  account_id: string;
  stripe_customer_id: string;
  stripe_subscription_id: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface AccountApiResult {
  id: string;
  name: string;
  type: string;
  created_on: string | null;
  settings: { enforce_twofactor: boolean };
}

export interface ZoneConfigApiResult {
  zone_id: string;
  enabled: boolean;
  price_per_crawl: number;
  currency: string;
  created_at: string;
  updated_at: string;
}

// ─── Computed/merged types ────────────────────────────────────────

export interface AccountContext {
  id: string;
  name: string;
  type: string;
  created_on: string | null;
}

export interface EligibilitySummary {
  eligible_count: number;
  ineligible_count: number;
  total_count: number;
}

export interface HealthReport {
  account: AccountContext;
  stripe: {
    configured: boolean;
    status: string | null;
    customer_id: string | null;
    subscription_id: string | null;
  };
  zone_eligibility: ZoneEligibilityItem[];
  zone_config: ZoneConfigApiResult | null;
  eligibility_summary: EligibilitySummary;
  gaps: string[];
}
