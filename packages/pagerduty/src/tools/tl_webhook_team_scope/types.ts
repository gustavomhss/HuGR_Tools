import type { WebhookTeamScopeParams } from "./schema.js";

export type { WebhookTeamScopeParams };

// ─── API response shapes ──────────────────────────────────────────

export interface TeamItem {
  id: string;
  name: string;
  description: string;
}

export interface TeamsResponse {
  teams: TeamItem[];
  total: number;
}

export interface WebhookSubscription {
  id: string;
  delivery_method: { url: string };
  filter: { type: string; id: string };
  active: boolean;
  created_at: string;
}

export interface WebhookSubscriptionsResponse {
  webhook_subscriptions: WebhookSubscription[];
  total: number;
}

// ─── Transformation output ────────────────────────────────────────

export interface ProvisioningDecision {
  decision: string;
  recommendedId: string | null;
  activeCount: number;
  inactiveCount: number;
  subscriptionCount: number;
  urlConflict: boolean;
}
