import type { StatusPostReadyParams } from "./schema.js";

export type { StatusPostReadyParams };

export interface StatusPage {
  id: string;
  name: string;
  type: string;
  published: boolean;
  url: string;
  updated_at: string;
}

export interface StatusPageService {
  id: string;
  name: string;
  type: string;
}

export interface BusinessService {
  id: string;
  name: string;
  description: string;
  point_of_contact: string;
  team: { id: string };
}

export interface IncidentSummary {
  id: string;
  title: string;
  status: string;
  urgency: string;
  created_at: string;
  resolved_at: string | null;
  service_id: string;
  service_name: string;
  escalation_policy_name: string;
  team_names: string[];
}

export interface ServiceImpactEntry {
  status_page_service_id: string;
  status_page_service_name: string;
  status_page_service_type: string;
  business_service_id: string | null;
  business_service_name: string | null;
  business_service_contact: string | null;
}
