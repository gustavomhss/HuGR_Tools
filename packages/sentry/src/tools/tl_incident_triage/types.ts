import type { IncidentTriageParams } from "./schema.js";

export type { IncidentTriageParams };

export interface IncidentListItem {
  id: string;
  identifier: string;
  title?: string;
  status: number;
  dateStarted: string;
  dateDetected: string;
  alertRule: {
    id: string;
    name: string;
  };
}

export interface AlertRuleTrigger {
  id: string;
  label: string;
  alertThreshold: number;
}

export interface AlertRuleResponse {
  id: string;
  name: string;
  status: number;
  aggregate: string;
  timeWindow: number;
  threshold: number;
  triggers: AlertRuleTrigger[];
  projects: string[];
  dateCreated: string;
}

export interface IncidentDetailResponse {
  id: string;
  title?: string;
  status: number;
  dateStarted: string;
  dateDetected: string;
  dateClosed: string | null;
  alertRule: {
    id: string;
    name: string;
    aggregate: string;
    timeWindow: number;
    threshold: number;
  };
  projects: string[];
}

export interface IncidentDetailWithRule extends IncidentDetailResponse {
  alertRuleDetail: AlertRuleResponse | null;
}

export interface IncidentSummaryItem {
  id: string;
  title: string;
  severityLabel: string;
  dateStarted: string;
}
