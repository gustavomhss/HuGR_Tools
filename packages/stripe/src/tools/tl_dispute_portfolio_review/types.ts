import type { Confidence, DataGap, Fingerprint, Recurrence } from "@hugr-datadog/shared/incident";

export type Recommendation = "FIGHT" | "ACCEPT" | "REFUND_INQUIRY" | "MISSED_DEADLINE";

export interface ReasonStats {
  reason: string;
  closed: number;
  won: number;
  lost: number;
  raw_win_rate: number | null;
  /** Beta-smoothed toward the global rate. */
  win_rate: number;
  amount_won: number;
  amount_lost: number;
}

export interface EvidenceFactor {
  factor: string;
  logit: number;
}

export interface OpenDisputeDecision {
  dispute: string;
  charge: string;
  reason: string;
  status: string;
  amount: number;
  currency: string;
  due_by: string | null;
  hours_left: number | null;
  base_p_win: number;
  p_win: number;
  factors: EvidenceFactor[];
  ev_fight: number;
  ev_accept: number;
  recommendation: Recommendation;
  why: string;
}

export interface Backtest {
  /** Closed disputes scored with leave-one-out reason rates. */
  n: number;
  brier: number;
  /** Brier of always predicting the global rate (lower is better; ours should be lower). */
  brier_baseline: number;
  skill: number;
}

export interface DisputePortfolioResult {
  tool: "stripe_dispute_portfolio_review";
  decision: string;
  currency: string;
  portfolio: {
    open: number;
    fight: number;
    accept: number;
    refund_inquiry: number;
    missed: number;
    at_stake: number;
    fight_amount: number;
    accept_amount: number;
    expected_recovery: number;
    ev_total_fight: number;
    /** EV lost if you fought everything instead (accept bucket). */
    ev_avoided_by_accepting: number;
    due_48h: number;
  };
  history: { closed: number; global_win_rate: number; by_reason: ReasonStats[]; backtest: Backtest };
  intake: {
    recent_per_day: number;
    baseline_per_day: number;
    ratio: number | null;
    onset: { at: string; z: number; value: number } | null;
    top_reasons_recent: Array<[string, number]>;
  };
  join: { checked: number; edge_error_at_charge: number; duplicate_sibling_found: number; sources: string[] };
  decisions: OpenDisputeDecision[];
  fingerprint: Fingerprint;
  recurrence: Recurrence;
  confidence: Confidence;
  degraded: boolean;
  data_gaps: DataGap[];
  truncated: boolean;
}
