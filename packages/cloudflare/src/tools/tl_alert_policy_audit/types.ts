import type { AlertPolicyAuditParams } from "./schema.js";

export type { AlertPolicyAuditParams };

// ─── API response shapes ─────────────────────────────────────────

export interface AccountResult {
  id: string;
  name: string;
  type: string;
}

export interface WebhookMechanism {
  id: string;
  name: string;
}

export interface PagerDutyMechanism {
  id: string;
  name: string;
}

export interface PolicyResult {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  alert_type: string;
  mechanisms: {
    webhooks: WebhookMechanism[];
    pagerduty: PagerDutyMechanism[];
    email: { id: string }[];
  };
  filters: Record<string, unknown>;
  created: string;
  modified: string;
}

export interface WebhookDestination {
  id: string;
  name: string;
  url: string;
  last_success: string | null;
  last_failure: string | null;
  created_at: string;
  type: string;
}

export interface PagerDutyDestination {
  id: string;
  name: string;
}

export interface HistoryEvent {
  id: string;
  alert_type: string;
  description: string;
  mechanism: string;
  mechanism_type: string;
  policy_id: string;
  sent: string;
}

// ─── Enriched internal types ──────────────────────────────────────

export type DestinationHealth = "HEALTHY" | "BROKEN" | "UNRESOLVED";

export interface EnrichedWebhookMechanism extends WebhookMechanism {
  destination_health: DestinationHealth;
  resolved_webhook: WebhookDestination | null;
}

export interface EnrichedPagerDutyMechanism extends PagerDutyMechanism {
  destination_health: DestinationHealth;
  resolved_pagerduty: PagerDutyDestination | null;
}

export interface EnrichedPolicy {
  id: string;
  name: string;
  enabled: boolean;
  alert_type: string;
  mechanisms: {
    webhooks: EnrichedWebhookMechanism[];
    pagerduty: EnrichedPagerDutyMechanism[];
    email: { id: string }[];
  };
}

export interface PerAccountData {
  account_id: string;
  account_name: string;
  policies: PolicyResult[];
  webhooks: WebhookDestination[];
  pagerduty: PagerDutyDestination[];
  history: HistoryEvent[];
  skipped: boolean;
}

// ─── Output row types ─────────────────────────────────────────────

export interface CoverageMatrixRow {
  account: string;
  alert_type: string;
  coverage_status: string;
  active_destinations: string;
  issues: string;
}

export interface BrokenDestinationRow {
  account: string;
  destination_name: string;
  type: string;
  url: string;
  last_success: string;
  last_failure: string;
}

export interface SilentFailureRow {
  account: string;
  policy_name: string;
  alert_type: string;
  days_without_delivery: string;
}

export interface SilentFailureRecord {
  account_id: string;
  account_name: string;
  policy_id: string;
  policy_name: string;
  alert_type: string;
  days_without_delivery: number;
}
