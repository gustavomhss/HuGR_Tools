import type { GatewayRuleAuditParams } from "./schema.js";

export type { GatewayRuleAuditParams };

// ─── API response shapes ──────────────────────────────────────────

export interface GatewayRuleSettings {
  block_page_enabled?: boolean;
  block_reason?: string;
  override_ips?: string[];
}

export interface GatewayRule {
  id: string;
  name: string;
  enabled: boolean;
  precedence: number;
  traffic_type: string;
  action: string;
  filters: string[];
  description: string;
  rule_settings: GatewayRuleSettings;
  created_at: string;
  updated_at: string;
}

export interface GatewayList {
  id: string;
  name: string;
  type: string;
  count: number;
  created_at: string;
  updated_at: string;
}

export interface LoggingTypeSettings {
  log_all: boolean;
  log_blocks: boolean;
}

export interface GatewayRulesResponse {
  result: GatewayRule[];
  result_info: { count: number };
}

export interface GatewayListsResponse {
  result: GatewayList[];
}

export interface LoggingResponse {
  result: {
    settings_by_rule_type: {
      dns?: LoggingTypeSettings;
      http?: LoggingTypeSettings;
      l4?: LoggingTypeSettings;
    };
  } | null;
}

// ─── Intermediate computation types ──────────────────────────────

export interface RulesByType {
  dns: GatewayRule[];
  http: GatewayRule[];
  l4: GatewayRule[];
  other: GatewayRule[];
}

export interface ConflictCandidate {
  type: string;
  ruleA: { id: string; name: string; precedence: number };
  ruleB: { id: string; name: string; precedence: number };
  gap: number;
  risk: "CRITICAL" | "HIGH";
}

export interface ListRefEntry {
  rule_id: string;
  rule_name: string;
  traffic_type: string;
  list_id: string;
  list_name: string | null;
  status: "VALID" | "STALE";
}

export interface LoggingCoverageEntry {
  type: string;
  log_all: boolean | null;
  log_blocks: boolean | null;
  coverage: "FULL" | "PARTIAL" | "NONE" | "UNAVAILABLE";
}

export interface AuditSummary {
  totalRules: number;
  byType: { dns: number; http: number; l4: number; other: number };
  disabledCount: number;
  conflictCount: number;
  criticalConflictCount: number;
  staleListCount: number;
  loggingGapCount: number;
  issueCount: number;
  typeCount: number;
}

