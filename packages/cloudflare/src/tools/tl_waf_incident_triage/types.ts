import type { WafIncidentTriageParams } from "./schema.js";

export type { WafIncidentTriageParams };

export interface ZoneInfo {
  id: string;
  name: string;
  status: string;
  accountId: string;
  accountName: string;
  planName: string;
  planId: string;
  phishingDetected: boolean;
}

export interface FirewallRuleRow {
  priority: string;
  action: string;
  description: string;
  expression: string;
  status: string;
}

export interface IpAccessRuleRow {
  mode: string;
  target: string;
  value: string;
  notes: string;
  scope: string;
}

export interface RulesetRow {
  name: string;
  kind: string;
  phase: string;
  version: string;
  lastUpdated: string;
}

export interface RuleSummary {
  totalCount: number;
  blockCount: number;
  allowCount: number;
  challengeCount: number;
  pausedCount: number;
  managedRulesetCount: number;
}
