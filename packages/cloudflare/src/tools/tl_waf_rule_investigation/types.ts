import type { WafRuleInvestigationParams } from "./schema.js";

export type { WafRuleInvestigationParams };

export interface WafPackage {
  id: string;
  name: string;
  description?: string;
  detection_mode?: string;
  sensitivity?: string;
  action_mode: string;
  modified_on: string;
}

export interface RuleGroup {
  id: string;
  name: string;
  mode: string;
  rules_count: number;
  modified_on: string;
  package_id: string;
}

export interface ManagedRuleset {
  id: string;
  name: string;
  description: string;
  kind: string;
  phase: string;
  version: string;
  last_updated: string;
}

export interface WafOverride {
  id: string;
  description: string;
  urls: string[];
  rules: Record<string, string>;
  rewrite_action: Record<string, string>;
  paused: boolean;
}

export interface EnrichedRuleGroup extends RuleGroup {
  is_disabled: boolean;
}

export interface SummaryStats {
  package_count: number;
  group_count: number;
  disabled_group_count: number;
  managed_ruleset_count: number;
  override_count: number;
}
