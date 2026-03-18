import type { SreAlertInvestigationParams } from "./schema.js";

export type { SreAlertInvestigationParams };

// ─── API response types ───────────────────────────────────────────

export interface NotificationPolicyMechanisms {
  email: Array<{ id: string }>;
  pagerduty: Array<{ id: string }>;
  webhooks: Array<{ id: string }>;
}

export interface NotificationPolicy {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  alert_type: string;
  mechanisms: NotificationPolicyMechanisms;
  filters: Record<string, unknown>;
  created: string;
  modified: string;
}

export interface AlertHistoryEvent {
  id: string;
  name: string;
  description: string;
  alert_type: string;
  sent: string;
}

export interface ZoneDetail {
  id: string;
  name: string;
  status: string;
  paused: boolean;
  type: string;
  name_servers: string[];
  account: { id: string; name: string };
  plan: { id: string; name: string };
  created_on: string;
  modified_on: string;
}

export interface LogpushJobRaw {
  id: number;
  name: string;
  dataset: string;
  destination_conf: string;
  enabled: boolean;
  last_complete: string;
  last_error: string | null;
  error_message: string | null;
  frequency: string;
}

export interface LogpushJobWithError extends LogpushJobRaw {
  has_error: boolean;
}

export interface SilenceSuppresses {
  type: string;
  label: string;
}

export interface SilenceItem {
  id: string;
  name: string;
  description: string;
  suppresses: SilenceSuppresses[];
  starts_at: string;
  ends_at: string;
}

// ─── API response wrapper types ───────────────────────────────────

export interface PolicyResponse {
  result: NotificationPolicy;
}

export interface HistoryResponse {
  result: AlertHistoryEvent[];
  result_info: { page: number; per_page: number; count: number; total_count: number };
}

export interface ZoneResponse {
  result: ZoneDetail;
}

export interface LogpushResponse {
  result: LogpushJobRaw[];
}

export interface SilencesResponse {
  result: SilenceItem[];
}

// ─── Computed stats types ─────────────────────────────────────────

export interface FiringStats {
  events: AlertHistoryEvent[];
  firingCount1h: number;
  firingCount24h: number;
}

export interface LogpushStats {
  jobs: LogpushJobWithError[];
  disabledCount: number;
  errorCount: number;
}
