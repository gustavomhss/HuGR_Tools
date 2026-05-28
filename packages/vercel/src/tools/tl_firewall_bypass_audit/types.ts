import type { FirewallBypassAuditParams } from "./schema.js";

export type { FirewallBypassAuditParams };

export interface BypassEntry {
  id: string;
  ip: string;
  action: string;
  notes: string;
}

export interface RuleCondition {
  type: string;
  op: string;
  neg: boolean;
  value: string;
}

export interface FirewallRule {
  id: string;
  name: string;
  active: boolean;
  action: string;
  conditions: RuleCondition[];
}

export interface FirewallStatus {
  enabled: boolean | null;
  attackModeActive: boolean | null;
  updatedAt: string | null;
}

export interface EnrichedBypass extends BypassEntry {
  matchedBlockingRules: FirewallRule[];
  bypassInteraction: "OVERRIDES_BLOCK" | "ORPHANED";
  riskLevel: "HIGH" | "MEDIUM" | "LOW";
}

export interface AuditSummary {
  totalBypasses: number;
  highRiskCount: number;
  mediumRiskCount: number;
  orphanedCount: number;
  totalActiveBlockingRules: number;
  firewallEnabled: boolean | null;
  attackModeActive: boolean | null;
  firewallUpdatedAt: string | null;
}
