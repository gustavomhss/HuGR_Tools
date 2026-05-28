import type { DisputePortfolioReviewParams } from "./schema.js";

export type { DisputePortfolioReviewParams };

// ─── Stripe API response shapes ──────────────────────────────────

export interface StripeListResponse<T> {
  data: T[];
  has_more: boolean;
}

export interface DisputeEvidence {
  reason: string;
  canceled?: {
    additional_documentation: string | null;
    cancellation_reason: string | null;
  } | null;
  fraudulent?: {
    additional_documentation: string | null;
    explanation: string | null;
  } | null;
  not_received?: {
    additional_documentation: string | null;
    expected_at: number | null;
  } | null;
  other?: {
    additional_documentation: string | null;
    explanation: string | null;
  } | null;
}

export interface IssuingDispute {
  id: string;
  status: string;
  created: number;
  amount: number;
  currency: string;
  transaction: string;
  evidence: DisputeEvidence;
}

export interface IssuingTransaction {
  id: string;
  amount: number;
  currency: string;
  created: number;
  card: string;
  cardholder: string;
  merchant_data: {
    name: string;
    category: string;
    city: string;
    country: string;
  };
  type: string;
}

export interface IssuingDisputeDetail {
  id: string;
  status: string;
  created: number;
  amount: number;
  currency: string;
  transaction: string;
  evidence: DisputeEvidence;
}

// ─── Transformation output types ─────────────────────────────────

export interface MerchantData {
  name: string;
  category: string;
  city: string;
  country: string;
}

export interface EnrichedDispute {
  id: string;
  status: string;
  created: number;
  amount: number;
  currency: string;
  transaction: string;
  evidence: DisputeEvidence;
  merchant: MerchantData | null;
  originalAmount: number | null;
  deadlineTs: number;
  daysRemaining: number;
  urgency: "URGENT" | "WARNING" | "OK";
}

export interface PortfolioMetrics {
  totalDisputes: number;
  statusBreakdown: {
    unsubmitted: number;
    submitted: number;
    won: number;
    lost: number;
    expired: number;
  };
  wonTotal: number;
  lostTotal: number;
  winRate: number | null;
  urgentCount: number;
  warningCount: number;
}
