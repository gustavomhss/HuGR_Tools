import type { OrchestrationPipelineInspectorParams } from "./schema.js";

export type { OrchestrationPipelineInspectorParams };

export interface OrchestrationMeta {
  id: string;
  name: string;
  description: string;
  integration_type: string;
  team_id: string;
  routes_count: number;
  created_at: string;
  updated_at: string;
}

export interface GlobalPathRulesRow {
  set_id: string;
  rule_id: string;
  label: string;
  condition_count: number;
  actions_summary: string;
}

export interface CacheVariablesRow {
  id: string;
  name: string;
  type: string;
  ttl_seconds: number;
  condition_count: number;
  configuration: string;
}

export interface RouterConfigurationRow {
  set_id: string;
  rule_id: string;
  label: string;
  route_to: string;
  condition_count: number;
}

export interface PipelineSummary {
  orchestration_name: string;
  orchestration_id: string;
  global_rule_count: number;
  cache_variable_count: number;
  router_rule_count: number;
  has_router: boolean;
}
