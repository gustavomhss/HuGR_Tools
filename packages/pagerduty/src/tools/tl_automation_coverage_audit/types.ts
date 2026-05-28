import type { AutomationCoverageAuditParams } from "./schema.js";

export type { AutomationCoverageAuditParams };

// ─── API response item shapes ─────────────────────────────────────

export interface RulesetItem {
  id: string;
  name: string;
  team: { id: string } | null;
  routing_keys: string[];
  created_at: string;
}

export interface OrchestrationItem {
  id: string;
  name: string;
  team: { id: string } | null;
  routes_count: number;
  integration_type: string;
  created_at: string;
  updated_at: string;
}

export interface ServiceItem {
  id: string;
  name: string;
  status: string;
  team: { id: string } | null;
  escalation_policy: { id: string };
}

export interface TeamItem {
  id: string;
  name: string;
  description: string;
}

export interface TriggerItem {
  id: string;
  type: string;
  service: { id: string } | null;
  workflow: { id: string; name: string };
  condition: string;
}

// ─── Computed matrix row shapes ───────────────────────────────────

export interface CoverageRow {
  serviceId: string;
  serviceName: string;
  teamId: string;
  teamName: string;
  hasRuleset: boolean;
  hasOrchestration: boolean;
  coverageType: string;
}

export interface WorkflowGapRow {
  serviceId: string;
  serviceName: string;
  teamId: string;
  teamName: string;
  hasTrigger: boolean;
  gapStatus: string;
}
