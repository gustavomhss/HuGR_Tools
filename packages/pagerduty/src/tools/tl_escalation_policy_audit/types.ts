import type { EscalationPolicyAuditParams } from "./schema.js";

export type { EscalationPolicyAuditParams };

export interface EscalationTarget {
  id: string;
  type: string;
  name: string;
}

export interface EscalationRule {
  id: string;
  escalation_delay_in_minutes: number;
  targets: EscalationTarget[];
}

export interface TeamRef {
  id: string;
  type?: string;
  name: string;
}

export interface EscalationPolicyDetail {
  id: string;
  name: string;
  description: string;
  num_loops: number;
  escalation_rules: EscalationRule[];
  teams: TeamRef[];
}

export interface ServiceEscalationPolicyRef {
  id: string;
  name: string;
  type: string;
}

export interface IncidentUrgencyRule {
  type: string;
  urgency: string;
}

export interface ServiceItem {
  id: string;
  name: string;
  status: string;
  description: string;
  escalation_policy: ServiceEscalationPolicyRef;
  teams: TeamRef[];
  created_at: string;
  updated_at?: string;
  incident_urgency_rule?: IncidentUrgencyRule;
}

export interface ReplacementCandidateWithCount {
  id: string;
  name: string;
  description: string;
  teams: TeamRef[];
  escalation_rules: EscalationRule[];
  escalation_rule_count: number;
}
