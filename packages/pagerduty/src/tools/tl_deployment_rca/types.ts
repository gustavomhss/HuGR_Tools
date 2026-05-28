import type { DeploymentRcaParams } from "./schema.js";

export type { DeploymentRcaParams };

export interface IncidentMeta {
  id: string;
  title: string;
  status: string;
  urgency: string;
  created_at: string;
  resolved_at: string | null;
  service_id: string;
  service_name: string;
  escalation_policy_id: string;
  escalation_policy_name: string;
}

export interface IncidentDuration {
  duration_seconds: number | null;
}

export interface ChangeEventBase {
  id: string;
  summary: string;
  type: string;
  timestamp: string;
  services: Array<{ id: string; name: string }>;
}

export interface RankedChangeEvent extends ChangeEventBase {
  rank: number;
  time_delta_seconds: number;
  proximity_label: string;
}

export interface DeploymentEvent extends ChangeEventBase {
  phase: string;
}

export interface MttrAnalysis {
  baseline_available: boolean;
  baseline_mttr_seconds: number | null;
  deviation_pct: number | null;
  label: string;
  total_incident_count?: number;
}

export interface CausalVerdict {
  verdict: string;
  top_candidate: ChangeEventBase | null;
  mode: string;
}
