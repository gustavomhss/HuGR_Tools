import type { RulesetMigrationPlannerParams } from "./schema.js";

export type { RulesetMigrationPlannerParams };

export interface RulesetItem {
  id: string;
  name: string;
  team: { id: string } | null;
  routing_keys: string[];
  created_at: string;
}

export interface ServiceData {
  id: string;
  name: string;
  status: string;
  escalation_policy: { id: string; name: string };
  teams: { id: string; name: string }[];
}

export interface RuleConditions {
  operator: string;
  subconditions: object[];
}

export interface RuleActions {
  route_to: string | null;
  severity: string | null;
  annotate: object | null;
  suppress: boolean;
}

export interface RulesetRuleData {
  id: string;
  position: number | null;
  disabled: boolean;
  catch_all: boolean;
  conditions: RuleConditions | null;
  actions: RuleActions;
}

export interface OrchestrationRuleData {
  id: string;
  label: string;
  conditions: object[];
  actions: object;
  disabled: boolean;
}

export interface OrchestrationSetData {
  id: string;
  rules: OrchestrationRuleData[];
}

export interface OrchestrationPathData {
  type: string;
  parent: { id: string; type: string };
  sets: OrchestrationSetData[];
  catch_all: { actions: object };
  created_at: string;
  updated_at: string;
}

export interface ServiceMeta {
  id: string;
  name: string;
  status: string;
  escalation_policy_id: string;
  escalation_policy_name: string;
  team_ids: string;
}

export interface ExistingOrchestration {
  configured: boolean;
  rule_count: number;
  sets: OrchestrationSetData[];
  created_at: string | null;
  updated_at: string | null;
}

export interface MigrationRuleRow {
  id: string;
  position: number | null;
  disabled: boolean;
  catch_all: boolean;
  conditions_raw: RuleConditions | null;
  conditions_summary: string;
  route_to: string | null;
  severity: string;
  suppress: boolean;
  migration_status: "MIGRATED" | "PENDING";
}

export interface MigrationSummaryStats {
  total_rules: number;
  pending_count: number;
  migrated_count: number;
  ruleset_name: string;
  orchestration_status: "CONFIGURED" | "NOT_CONFIGURED";
}
