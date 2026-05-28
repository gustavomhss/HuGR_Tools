import type { EscalationResolverParams } from "./schema.js";

export type { EscalationResolverParams };

export interface IncidentData {
  id: string;
  title: string;
  status: string;
  urgency: string;
  created_at: string;
  service: { id: string; summary: string };
  escalation_policy: { id: string; summary: string };
}

export interface ServiceData {
  id: string;
  name: string;
  status: string;
  escalation_policy: { id: string; summary: string };
  teams: Array<{ id: string; summary: string }>;
}

export interface EscalationRule {
  id: string;
  escalation_delay_in_minutes: number;
  targets: Array<{ id: string; type: string; summary: string }>;
}

export interface EscalationPolicyData {
  id: string;
  name: string;
  description: string | null;
  num_loops: number;
  on_call_handoff_notifications: string;
  teams: Array<{ id: string; summary: string }>;
  escalation_rules: EscalationRule[];
}

export interface TeamData {
  id: string;
  name: string;
  description: string | null;
  default_role: string;
  parent: { id: string; summary: string } | null;
}

export interface LeveledRule {
  level: string;
  escalation_delay_in_minutes: number;
  targetType: string;
  targets: string;
}
