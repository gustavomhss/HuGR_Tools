import type { FraudEntityChargeEnrichmentParams } from "./schema.js";

export type { FraudEntityChargeEnrichmentParams };

export interface DisputeItem {
  id: string;
  charge: string;
  payment_intent: string;
  amount: number;
  currency: string;
  status: string;
  reason: string;
  created: number;
  evidence_details: {
    due_by: number;
    submission_count: number;
  };
}

export interface EFWItem {
  id: string;
  charge: string;
  payment_intent: string;
  fraud_type: string;
  actionable: boolean;
  created: number;
}

export interface ReviewItem {
  id: string;
  charge: string;
  payment_intent: string;
  open: boolean;
  opened_reason: string;
  closed_reason: string | null;
  created: number;
}

export interface ChargeDetail {
  id: string;
  amount: number;
  currency: string;
  status: string;
  customer: string;
  payment_method: string;
  payment_method_details: {
    type: string;
    card?: {
      brand: string;
      last4: string;
      country: string;
      fingerprint: string;
    };
  };
  billing_details: {
    email: string;
    name: string;
    address: { country: string };
  };
  outcome: {
    risk_level: string;
    risk_score: number;
    type: string;
    reason: string | null;
  };
  radar_options: { session: string | null };
  metadata: Record<string, string>;
  created: number;
}

export interface EnrichedDispute extends DisputeItem {
  chargeDetail: ChargeDetail | null;
  efwList: EFWItem[];
  reviewList: ReviewItem[];
  hasEfw: boolean;
  inReview: boolean;
}

export interface SummaryData {
  totalDisputes: number;
  disputesByStatus: Record<string, number>;
  disputesByReason: Record<string, number>;
  totalEfwCount: number;
  actionableEfwCount: number;
  openReviewCount: number;
  totalExposureMinorUnits: number;
  currency: string;
  disputesWithEfw: number;
  disputesInReview: number;
}

export interface ValueListEntry {
  fraud_type: string;
  count: number;
  actionable_count: number;
}
