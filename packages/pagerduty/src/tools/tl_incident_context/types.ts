import type { IncidentContextParams } from "./schema.js";

export type { IncidentContextParams };

export interface IncidentEnriched {
  id: string;
  title: string;
  status: string;
  urgency: string;
  incident_number: number;
  created_at: string;
  last_status_change_at: string;
  service_id: string;
  service_name: string;
  escalation_policy_name: string;
  assigned_to: string;
  teams: string;
  priority_name: string | null;
  first_acknowledger: string | null;
  first_ack_at: string | null;
  service_status: string | null;
  service_description: string | null;
  service_teams: string | null;
}

export interface ChangeEventItem {
  id: string;
  summary: string;
  type: string;
  timestamp: string;
  service_name: string;
}

export interface LogEntryItem {
  id: string;
  type: string;
  summary: string;
  created_at: string;
  agent_name: string;
  channel_type: string;
}

export interface CustomFieldItem {
  name: string;
  value: string;
  datatype: string;
}

export interface TemplateItem {
  id: string;
  name: string;
  description: string;
  templated_type: string;
}
