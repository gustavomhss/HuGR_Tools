import type { AlertNoiseAuditParams } from "./schema.js";

export type { AlertNoiseAuditParams };

export interface AlertRuleItem {
  id: string;
  name: string;
  status: number;
  aggregate: string;
  timeWindow: number;
  threshold: number;
  projects: string[];
  dateCreated: string;
}

export interface IncidentItem {
  id: string;
  status: number;
  dateStarted: string;
  dateDetected: string;
  alertRule: { id: string; name: string } | null;
}

export interface EnrichedRule extends AlertRuleItem {
  incidentCount: number;
  incidentPct: string;
  fullConfig?: AlertRuleFullConfig | null;
  triggers?: TriggerItem[];
}

export interface AlertRuleFullConfig {
  id: string;
  name: string;
  status: number;
  aggregate: string;
  timeWindow: number;
  threshold: number;
  thresholdType: number;
  resolveThreshold: number;
  projects: string[];
  dateCreated: string;
  dateModified: string;
}

export interface TriggerAction {
  type: string;
  targetType: string;
  targetIdentifier: string;
}

export interface TriggerItem {
  id: string;
  label: string;
  thresholdType: number;
  alertThreshold: number;
  resolveThreshold: number;
  actions: TriggerAction[];
}

export interface NoiseSummary {
  totalRules: number;
  totalIncidents: number;
  rulesWithIncidents: number;
  silentRulesCount: number;
  topRuleIncidentPct: number;
  analysisWindowDays: number;
  organizationSlug: string;
}
