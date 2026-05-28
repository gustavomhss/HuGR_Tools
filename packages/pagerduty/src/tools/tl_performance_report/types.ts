import type { PerformanceReportParams } from "./schema.js";

export type { PerformanceReportParams };

// ─── API response types ───────────────────────────────────────────

export interface ServiceMetric {
  service_id: string;
  mean_time_to_resolve: number;
  mean_time_to_first_ack: number;
  total_incident_count: number;
  mean_assignment_count?: number;
}

export interface TeamMetric {
  team_id: string;
  mean_time_to_resolve: number;
  mean_time_to_first_ack: number;
  total_incident_count: number;
}

export interface ResponderMetric {
  responder_id: string;
  responder_name: string;
  mean_time_to_resolve: number;
  mean_time_to_first_ack: number;
  total_incident_count: number;
  mean_assignment_count?: number;
}

export interface ServiceMetricsResponse {
  data: ServiceMetric[];
  aggregate_unit: string;
}

export interface TeamMetricsResponse {
  data: TeamMetric[];
  aggregate_unit: string;
}

export interface ResponderMetricsResponse {
  data: ResponderMetric[];
  aggregate_unit: string;
}

export interface IncidentsResponse {
  incidents: Array<{
    id: string;
    title: string;
    status: string;
    urgency: string;
    created_at: string;
    service: { id: string; name: string };
    teams: Array<{ id: string }>;
  }>;
  total: number;
  more: boolean;
}

export interface ServiceItem {
  id: string;
  name: string;
  status: string;
  escalation_policy: { id: string };
}

export interface ServicesResponse {
  services: ServiceItem[];
  total: number;
  more: boolean;
}

export interface TeamItem {
  id: string;
  name: string;
  description: string;
}

export interface TeamsResponse {
  teams: TeamItem[];
  total: number;
  more: boolean;
}

export interface EscalationRule {
  escalation_delay_in_minutes: number;
  targets: Array<{ id: string; type: string; name: string }>;
}

export interface EscalationPolicy {
  id: string;
  name: string;
  description: string;
  escalation_rules: EscalationRule[];
  teams: Array<{ id: string; name: string }>;
  num_loops: number;
}

export interface EscalationPolicyResponse {
  escalation_policy: EscalationPolicy;
}

// ─── Enriched metric types ────────────────────────────────────────

export interface EnrichedServiceMetric extends ServiceMetric {
  service_name: string;
  mttr_min: number;
  mttfa_min: number;
  is_outlier: boolean;
}

export interface EnrichedTeamMetric extends TeamMetric {
  team_name: string;
  mttr_min: number;
  mttfa_min: number;
  is_outlier: boolean;
}

export interface EnrichedResponderMetric extends ResponderMetric {
  mttr_min: number;
  mttfa_min: number;
  is_outlier: boolean;
}
