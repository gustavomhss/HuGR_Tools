import type { IncidentAutomationTriageParams } from "./schema.js";

export type { IncidentAutomationTriageParams };

// ─── API response shapes ──────────────────────────────────────────

export interface IncidentResponse {
  incident: {
    id: string;
    title: string;
    status: string;
    urgency: string;
    service: { id: string; summary: string };
    escalation_policy: { id: string; summary: string };
    teams: Array<{ id: string; summary: string }>;
    created_at: string;
  };
}

export interface AutomationAction {
  id: string;
  name: string;
  description: string;
  type: string;
  runner_id: string | null;
  last_run_at: string | null;
  created_at: string;
  script?: string | null;
}

export interface ActionsResponse {
  actions: AutomationAction[];
}

export interface ActionDetailResponse {
  action: AutomationAction;
}

export interface IncidentWorkflow {
  id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface WorkflowsResponse {
  incident_workflows: IncidentWorkflow[];
}

// ─── Derived / computed types ─────────────────────────────────────

export interface AnnotatedWorkflow extends IncidentWorkflow {
  staleness_label: "RECENT" | "STALE";
}

export interface IncidentContext {
  id: string;
  title: string;
  status: string;
  urgency: string;
  service_id: string;
  service_name: string;
  escalation_policy_id: string;
  teams: Array<{ id: string; summary: string }>;
  created_at: string;
}

export interface RunbookReadiness {
  runbook_ready: boolean;
  last_run_age_hours: number | null;
  action_count: number;
  workflow_count: number;
}
