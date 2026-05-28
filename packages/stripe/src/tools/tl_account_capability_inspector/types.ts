import type { AccountCapabilityInspectorParams } from "./schema.js";

export type { AccountCapabilityInspectorParams };

export interface CapabilityRequirements {
  currently_due: string[];
  past_due: string[];
  eventually_due: string[];
  pending_verification: string[];
  disabled_reason: string | null;
  errors: Array<{ code: string; reason: string; requirement: string }>;
}

export interface AccountResponse {
  id: string;
  object: string;
  email: string;
  business_type: string;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  details_submitted: boolean;
  created: number;
  type: string;
  requirements: CapabilityRequirements;
}

export interface CapabilityItem {
  id: string;
  object: string;
  account: string;
  requested: boolean;
  requested_at: number | null;
  status: string;
  requirements: CapabilityRequirements;
}

export interface StripeListResponse<T> {
  object: string;
  data: T[];
  has_more: boolean;
}

export interface ChargeOutcome {
  type: string;
  reason: string | null;
  seller_message: string | null;
  network_status: string;
}

export interface ChargeItem {
  id: string;
  object: string;
  amount: number;
  currency: string;
  status: string;
  failure_code: string | null;
  failure_message: string | null;
  created: number;
  payment_intent: string | null;
  outcome: ChargeOutcome;
}

export interface AccountSummary {
  id: string;
  object: string;
  email: string;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  created: number;
}

export interface AccountStatus {
  id: string;
  email: string;
  business_type: string;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  details_submitted: boolean;
  disabled_reason: string | null;
  account_currently_due: string[];
  account_past_due: string[];
  account_pending_verification: string[];
}

export interface CapabilityRow {
  id: string;
  status: string;
  requested: boolean;
  disabled_reason: string | null;
  currently_due_count: number;
  past_due_count: number;
  requirements_currently_due: string[];
  requirements_past_due: string[];
}

export interface RequirementItem {
  capability: string;
  requirement: string;
  urgency: "past_due" | "currently_due";
}

export interface RequirementsByParty {
  merchant: RequirementItem[];
  stripe: RequirementItem[];
}

export interface ChargeFailures {
  failures: ChargeItem[];
  failureCodeCounts: Record<string, number>;
  totalFailed: number;
  totalFailedAmount: number;
}

export interface Summary {
  blocked_count: number;
  active_count: number;
  open_requirements: number;
  past_due_count: number;
  failed_charge_count: number;
  failed_charge_amount_cents: number;
}
