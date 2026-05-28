import type { WebhookHealthInvestigationParams } from "./schema.js";

export type { WebhookHealthInvestigationParams };

export interface StripeListResponse<T> {
  data: T[];
  has_more: boolean;
}

export interface AccountResponse {
  id: string;
  email: string;
  business_type: string;
  charges_enabled: boolean;
  payouts_enabled: boolean;
  created: number;
}

export interface AccountContext {
  id: string;
  email: string;
  charges_enabled: boolean;
  payouts_enabled: boolean;
}

export interface WebhookEndpointResponse {
  id: string;
  url: string;
  status: string;
  enabled_events: string[];
  api_version: string;
  created: number;
  livemode: boolean;
  application?: string;
  description?: string | null;
  metadata?: Record<string, unknown>;
}

export interface EndpointConfig {
  id: string;
  url: string;
  status: string;
  enabled_events: string[];
  api_version: string;
  created: number;
  livemode: boolean;
  description: string | null;
  endpoint_age_days: number;
  events_scope: string;
}

export interface EventItem {
  id: string;
  type: string;
  created: number;
  livemode: boolean;
  pending_webhooks: number;
  request: { id: string; idempotency_key: string | null } | null;
  data: { object: Record<string, unknown> };
}

export interface EnrichedEvent {
  id: string;
  type: string;
  created: number;
  pending_webhooks: number;
  delivery_status: string;
  request: { id: string; idempotency_key: string | null } | null;
}

export interface DeliveryMetrics {
  total_events: number;
  delivered_count: number;
  pending_count: number;
  failure_rate_pct: number;
  oldest_pending_timestamp: number | null;
  newest_event_timestamp: number | null;
}

export interface HealthSummary {
  endpoint_id: string;
  endpoint_url: string;
  endpoint_status: string;
  endpoint_age_days: number;
  events_scope: string;
  api_version: string;
  livemode: boolean;
  total_endpoints_on_account: number;
  total_events_inspected: number;
  delivered_count: number;
  pending_count: number;
  failure_rate_pct: number;
  oldest_pending_timestamp: number | null;
  newest_event_timestamp: number | null;
  account_context: AccountContext | null;
}
