import type { TreasuryProvisioningCheckParams } from "./schema.js";

export type { TreasuryProvisioningCheckParams };

// ─── Gate result ─────────────────────────────────────────────────

export interface GateResult {
  gate: string;
  status: "PASS" | "FAIL";
  detail: string;
}

// ─── API response shapes ─────────────────────────────────────────

export interface AccountResponse {
  id: string;
  object: string;
  business_type: string;
  country: string;
  default_currency: string;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  requirements: { disabled_reason: string | null; currently_due: string[] };
}

export interface CapabilityItem {
  id: string;
  object: string;
  account: string;
  status: string;
  requirements: { disabled_reason: string | null; currently_due: string[] } | null;
}

export interface FcAccount {
  id: string;
  object: string;
  institution_name: string;
  status: string;
  subcategory: string;
}

export interface FaListItem {
  id: string;
  object: string;
  status: string;
  country: string;
  currency: string;
}

export interface RawFaDetail {
  id: string;
  object: string;
  status: string;
  country: string;
  currency: string;
  features?: {
    inbound_flows?: {
      requested?: boolean;
      status?: string;
      status_details?: { code: string; resolution: string }[];
    };
    outbound_payments?: {
      requested?: boolean;
      status?: string;
      status_details?: { code: string; resolution: string }[];
    };
    outbound_flows?: {
      requested?: boolean;
      status?: string;
      status_details?: { code: string; resolution: string }[];
    };
  };
  balance?: {
    cash?: { usd?: number };
    inbound_pending?: { usd?: number };
    outbound_pending?: { usd?: number };
  };
}

export interface StripeListResponse<T> {
  object: string;
  data: T[];
  has_more?: boolean;
}

// ─── Computed intermediate types ─────────────────────────────────

export interface TreasuryCapabilityInfo {
  status: string;
  requirements: { disabled_reason: string | null; currently_due: string[] } | null;
}

export interface FaDetails {
  id: string;
  status: string;
  inbound_flows_status: string;
  outbound_payments_status: string;
  balance_cash_usd: number;
}
