import type { Confidence, Fingerprint, Recurrence, DataGap } from "@hugr-datadog/shared/incident";
import type { DeclineClass } from "../../incident/declines.js";
import type { InfraJoin } from "../../incident/infra.js";
import type { OnsetResult } from "../../incident/onset.js";

export type ChurnKind = "involuntary" | "voluntary" | "dispute" | "unknown";
export type InvoluntaryCause = DeclineClass | "infra_blocked";

export type Verdict =
  | "INFRA_DRIVEN_INVOLUNTARY_CHURN"
  | "PAYMENT_DRIVEN_INVOLUNTARY_CHURN"
  | "VOLUNTARY_CHURN_SPIKE"
  | "MIXED_CHURN_SPIKE"
  | "NO_SPIKE";

export interface CancellationRow {
  subscription: string;
  customer: string;
  canceled_at: number;
  kind: ChurnKind;
  reason: string | null;
  feedback: string | null;
  cause: InvoluntaryCause | null;
  decline_code: string | null;
  failures: number;
  /** A payment failure or the cancellation itself fell inside an infra episode. */
  infra_linked: boolean;
  mrr: number;
  currency: string;
  plan: string;
  recovery_p: number;
  last_invoice: string | null;
}

export interface ImpactSummary {
  currency: string;
  mrr_lost: number;
  involuntary_mrr: number;
  voluntary_mrr: number;
  dispute_mrr: number;
  unknown_mrr: number;
  infra_linked_mrr: number;
  recoverable_mrr: number;
  /** Open invoices that failed in-window and are still in dunning (not yet churned). */
  at_risk_mrr: number;
  at_risk_invoices: number;
  arr_lost: number;
  other_currencies: Record<string, number>;
  unpriced_subscriptions: number;
}

export interface CancellationSpikeResult {
  tool: "stripe_cancellation_spike_analysis";
  verdict: Verdict;
  decision: string;
  window: { start: string; end: string; bucket_minutes: number; baseline_start: string };
  counts: { total: number; involuntary: number; voluntary: number; dispute: number; unknown: number; involuntary_share: number; infra_linked: number; infra_linked_share: number };
  /** Onset of the involuntary series when it spiked, else of all cancellations. */
  onset: (NonNullable<OnsetResult["onset"]> & { series: "involuntary" | "all"; lead_lag_vs_infra_sec: number | null }) | null;
  baseline: OnsetResult["baseline"] & { rate_ratio: number | null; spike: boolean };
  join: { cancellations: InfraJoin; payment_failures: InfraJoin | null };
  causes: Array<{ cause: InvoluntaryCause; count: number; share: number; mrr: number; recoverable_mrr: number; top_codes: Array<[string, number]> }>;
  voluntary_feedback: Array<[string, number]>;
  plans: Array<{ plan: string; count: number; mrr: number }>;
  impact: ImpactSummary;
  top_recoverable: Array<Pick<CancellationRow, "subscription" | "customer" | "cause" | "mrr" | "recovery_p" | "last_invoice" | "infra_linked">>;
  fingerprint: Fingerprint;
  recurrence: Recurrence;
  confidence: Confidence;
  degraded: boolean;
  data_gaps: DataGap[];
  truncated_sources: string[];
}
