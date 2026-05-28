import type { FraudCoverageGapAnalysisParams } from "./schema.js";

export type { FraudCoverageGapAnalysisParams };

// ─── API response shapes ─────────────────────────────────────────

export interface ChargeRecord {
  id: string;
  amount: number;
  currency: string;
  status: string;
  disputed: boolean;
  created: number;
}

export interface ChargeResponse {
  data: ChargeRecord[];
  has_more: boolean;
}

export interface EfwRecord {
  id: string;
  charge: string | null;
  payment_intent: string | null;
  fraud_type: string;
  actionable: boolean;
  created: number;
}

export interface EfwResponse {
  data: EfwRecord[];
  has_more: boolean;
}

export interface DisputeRecord {
  id: string;
  charge: string | null;
  payment_intent: string | null;
  amount: number;
  currency: string;
  reason: string;
  status: string;
  created: number;
}

export interface DisputeResponse {
  data: DisputeRecord[];
  has_more: boolean;
}

// ─── Computed metric types ───────────────────────────────────────

export interface CurrencyGroup {
  count: number;
  amount: number;
}

export interface ChargeMetrics {
  totalChargeCount: number;
  totalChargeAmount: number;
  currencyBreakdown: Map<string, CurrencyGroup>;
  hasTruncation: boolean;
}

export interface ReasonCount {
  reason: string;
  count: number;
  amount: number;
}

export interface DisputeMetrics {
  disputeCount: number;
  disputeAmount: number;
  disputeRate: number;
  visaThresholdBreached: boolean;
  disputeReasonMap: ReasonCount[];
  disputedChargeIdSet: Set<string>;
  hasTruncation: boolean;
}

export interface EfwByType {
  fraud_type: string;
  count: number;
}

export interface RadarCoverageMetrics {
  efwCount: number;
  radaredChargesCount: number;
  radarCoveragePct: number;
  disputedWithEFW: number;
  disputedWithoutEFW: number;
  efwByType: EfwByType[];
  hasTruncation: boolean;
}

export interface RuleRecommendation {
  priority: "CRITICAL" | "HIGH" | "MEDIUM";
  text: string;
}

export interface GapSummary {
  gapScore: number;
  coverageRisk: "LOW_RISK" | "MODERATE_RISK" | "HIGH_RISK";
  ruleRecommendations: RuleRecommendation[];
  visaThresholdBreached: boolean;
}
