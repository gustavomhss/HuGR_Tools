import type { WorkflowFinderParams } from "./schema.js";

export type { WorkflowFinderParams };

export interface IncidentResponse {
  id: string;
  title: string;
  status: string;
  urgency: string;
  service: { id: string; name: string };
  escalation_policy: { id: string; name: string };
  created_at: string;
}

export interface WorkflowSummary {
  id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface WorkflowStep {
  id: string;
  name: string;
  action_configuration: { action_id: string };
}

export interface WorkflowTrigger {
  id: string;
  type: string;
  condition: string;
}

export interface WorkflowDetail {
  id: string;
  name: string;
  description: string;
  steps: WorkflowStep[];
  triggers: WorkflowTrigger[];
  created_at: string;
  updated_at: string;
}

export interface EnrichedWorkflow {
  id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
  steps?: WorkflowStep[];
  triggers?: WorkflowTrigger[];
}
