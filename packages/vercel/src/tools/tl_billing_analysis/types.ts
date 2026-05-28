import type { BillingAnalysisParams } from "./schema.js";

export type { BillingAnalysisParams };

// ─── API response shapes ─────────────────────────────────────────

export interface BillingCharge {
  id: string;
  amount: number;
  currency: string;
  description: string;
  category: string;
  createdAt: string;
  billingPeriod: { start: string; end: string };
}

export interface BillingChargesResponse {
  charges: BillingCharge[];
}

export interface ContractCommitment {
  id: string;
  product: string;
  amount: number;
  currency: string;
  usedAmount: number;
  remainingAmount: number;
  startDate: string;
  endDate: string;
  status: string;
}

export interface ContractCommitmentsResponse {
  commitments: ContractCommitment[];
}

export interface TeamInfo {
  id: string;
  name: string;
  slug: string;
  plan: string;
  memberCount: number;
  createdAt: number;
}

// ─── Computed / intermediate types ──────────────────────────────

export interface CategorySummary {
  category: string;
  totalAmount: number;
  chargeCount: number;
}

export interface EnrichedCommitment extends ContractCommitment {
  utilizationPct: number;
  daysRemaining: number;
}
