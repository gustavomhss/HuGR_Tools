import type { Confidence, DataGap, Fingerprint, Recurrence } from "@hugr-datadog/shared/incident";
import type { InfraJoin } from "../../incident/infra.js";

export type ClusterPattern = "ORPHANED_CHARGE" | "CLIENT_DOUBLE_SUBMIT" | "RETRY_WITHOUT_IDEMPOTENCY" | "DISTINCT_ORDERS";
export type ClusterState = "OPEN" | "REFUND_IN_PROGRESS" | "RESOLVED" | "DISPUTED";

export interface DuplicateCluster {
  payer: string;
  customer: string | null;
  currency: string;
  amount: number;
  charges: string[];
  first_at: string;
  gap_sec: number;
  pattern: ClusterPattern;
  state: ClusterState;
  infra_linked: boolean;
  /** Σ excess charges − refunded on them. */
  excess_open: number;
  excess_total: number;
  /** Charge ids to refund to make the customer whole. */
  refund_candidates: string[];
  why: string;
}

export interface RefundIssue {
  refund: string;
  charge: string | null;
  amount: number;
  currency: string;
  status: string;
  age_hours: number;
  kind: "FAILED" | "REQUIRES_ACTION" | "STUCK_PENDING";
  failure_reason: string | null;
  fix: string;
}

export type Verdict = "ORPHANED_CHARGES_FROM_EDGE_FAILURE" | "CLIENT_SIDE_DUPLICATES" | "REFUND_PIPELINE_ISSUE" | "ISOLATED_CASES" | "CLEAN";

export interface ChargeRefundResult {
  tool: "stripe_ops_charge_refund_resolver";
  verdict: Verdict;
  decision: string;
  currency: string;
  window: { start: string; end: string; bucket_minutes: number };
  counts: { charges: number; succeeded: number; clusters: number; excess_charges: number; customers_affected: number; orphaned_clusters: number; orphaned_share: number; paid_no_order: number; identifiable_share: number };
  onset: { at: string; z: number; value: number; lead_lag_vs_infra_sec: number | null } | null;
  join: InfraJoin;
  impact: {
    excess_total: number;
    excess_open: number;
    excess_refunding: number;
    paid_no_order_amount: number;
    refund_issue_amount: number;
    /** open_excess × P(dispute) + n_open × P(dispute) × fee */
    dispute_exposure: number;
  };
  clusters: DuplicateCluster[];
  paid_no_order: Array<{ charge: string; amount: number; at: string }>;
  refund_issues: RefundIssue[];
  focus: DuplicateCluster | null;
  fingerprint: Fingerprint;
  recurrence: Recurrence;
  confidence: Confidence;
  degraded: boolean;
  data_gaps: DataGap[];
  truncated_sources: string[];
}
