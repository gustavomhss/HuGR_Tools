import type { BusinessServiceWeeklyBriefingParams } from "./schema.js";

export type { BusinessServiceWeeklyBriefingParams };

export interface BusinessServiceRecord {
  id: string;
  name: string;
  description: string;
  point_of_contact: string | null | undefined;
  team: { id: string; name: string } | null | undefined;
}

export interface IncidentRecord {
  id: string;
  title: string;
  status: string;
  urgency: string;
  created_at: string;
  service: { id: string; name: string };
  business_services: Array<{ id: string; name: string }>;
}

export interface EnrichedBusinessService {
  id: string;
  name: string;
  description: string;
  point_of_contact: string | null | undefined;
  team_name: string | null | undefined;
  triggered_count: number;
  acknowledged_count: number;
  resolved_count: number;
  high_urgency_count: number;
  total_incident_count: number;
  incidents_list: IncidentRecord[];
}

export interface BusinessServicesResponse {
  business_services: BusinessServiceRecord[];
  total: number;
  more: boolean;
}

export interface IncidentsResponse {
  incidents: IncidentRecord[];
  total: number;
  more: boolean;
}
