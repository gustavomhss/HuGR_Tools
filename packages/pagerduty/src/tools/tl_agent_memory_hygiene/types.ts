import type { AgentMemoryHygieneParams } from "./schema.js";

export type { AgentMemoryHygieneParams };

export interface SreMemoryEntry {
  id: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface SreMemoriesResponse {
  memories: SreMemoryEntry[];
  more: boolean;
  total: number;
}

export interface IncidentItem {
  id: string;
  title: string;
  status: string;
  urgency: string;
  service?: { id: string; name: string };
  created_at: string;
  resolved_at?: string | null;
}

export interface IncidentsResponse {
  incidents: IncidentItem[];
  more: boolean;
  total: number;
}

export interface IncidentDetail {
  id: string;
  title: string;
  status: string;
  urgency: string;
  service?: { id: string; name: string };
  created_at: string;
  resolved_at?: string | null;
  body?: { details?: string };
}

export interface IncidentDetailResponse {
  incident: IncidentDetail;
}

export interface RawMemory {
  id: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
  age_days: number;
}

export interface ResolvedIncident {
  id: string;
  title: string;
  service_id: string | null;
  service_name: string | null;
  created_at: string;
  resolved_at: string | null;
  title_tokens: string[];
}

export interface ClassifiedMemory {
  id: string;
  title: string;
  age_days: number;
  incident_match_count: number;
  classification: string;
  recommended_action: string;
  correction_needed: boolean;
  relevance_score: number | null;
}

export interface MemorySummary {
  total_memories: number;
  stale_count: number;
  active_count: number;
  relevant_count: number;
  irrelevant_count: number;
  unscored_count: number;
  correction_needed_count: number;
  incident_count: number;
}
