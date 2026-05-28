import type { WorkflowIntegrationSetupParams } from "./schema.js";

export type { WorkflowIntegrationSetupParams };

export interface WorkflowIntegration {
  id: string;
  name: string;
  type: string;
  vendor: { id: string; name: string };
}

export interface WorkflowIntegrationConnection {
  id: string;
  name: string;
  authentication_type: string;
  status: string;
  last_authenticated_at: string;
}

export interface IncidentWorkflowSummary {
  id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface IncidentWorkflowStep {
  id: string;
  name: string;
  action_id: string;
  inline_steps_parameters: unknown[];
}

export interface IncidentWorkflowTrigger {
  id: string;
  type: string;
  condition: string;
}

export interface IncidentWorkflowDetail {
  id: string;
  name: string;
  description: string;
  steps: IncidentWorkflowStep[];
  triggers: IncidentWorkflowTrigger[];
  created_at: string;
  updated_at: string;
}

export type EnrichedStep = IncidentWorkflowStep & { position: number };
