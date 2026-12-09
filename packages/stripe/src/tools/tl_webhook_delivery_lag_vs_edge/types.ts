import type { Confidence, DataGap, Fingerprint, Recurrence } from "@hugr-datadog/shared/incident";
import type { InfraJoin } from "../../incident/infra.js";

export type Verdict =
  | "ENDPOINT_DISABLED"
  | "RECEIVER_REJECTING_WAF"
  | "RECEIVER_REJECTING_SIGNATURE"
  | "RECEIVER_5XX"
  | "RECEIVER_TIMEOUT"
  | "NO_EDGE_TRAFFIC"
  | "STRIPE_SIDE_DELAY"
  | "BACKLOG_CAUSE_UNKNOWN"
  | "HEALTHY";

export interface EndpointHealth {
  id: string;
  url: string;
  status: string;
  host: string;
  path: string;
  /** Pending events whose type this endpoint subscribes to. */
  pending_matching: number;
  /** Pending event types ONLY this endpoint subscribes to (strong attribution). */
  exclusive_pending: number;
  edge: { requests: number; err5xx: number; err4xx: number; error_rate: number; rejection_rate: number } | null;
  suspect_score: number;
}

export interface WebhookLagResult {
  tool: "stripe_webhook_delivery_lag_vs_edge";
  verdict: Verdict;
  decision: string;
  window: { start: string; end: string; bucket_minutes: number };
  delivery: {
    events: number;
    pending: number;
    pending_share: number;
    /** Pending older than the grace period (true backlog). */
    backlog: number;
    lag_p50_sec: number | null;
    lag_p95_sec: number | null;
    lag_max_sec: number | null;
    expiring_soon: number;
    pending_by_type: Array<[string, number]>;
  };
  /** First bucket where ≥50% of events (and ≥2) are still undelivered. */
  onset: { at: string; pending_share: number; value: number; lead_lag_vs_edge_sec: number | null } | null;
  edge: {
    status_mix: Array<[string, number]>;
    rejection_share: number;
    timeout_buckets: number;
    max_origin_ms: number;
    requests: number;
  } | null;
  join: InfraJoin;
  endpoints: EndpointHealth[];
  /** Events in window that disabled endpoints subscribe to (never delivered, not counted as pending). */
  missed_by_disabled: number;
  impact: {
    currency: string;
    money_in_pending: number;
    financial_events_pending: number;
    customers_affected: number;
    expiring_event_ids: string[];
  };
  fingerprint: Fingerprint;
  recurrence: Recurrence;
  confidence: Confidence;
  degraded: boolean;
  data_gaps: DataGap[];
  truncated_sources: string[];
}
