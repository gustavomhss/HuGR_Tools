import type { RelatedIncidentAuditParams } from "./schema.js";

export type { RelatedIncidentAuditParams };

export interface RelatedIncidentService {
  id: string;
  summary: string;
}

export interface RelatedIncidentItem {
  id: string;
  title: string;
  status: string;
  urgency: string;
  created_at: string;
  service: RelatedIncidentService;
}

export interface RelatedIncidentRelationship {
  type: string;
}

export interface RelatedIncidentCandidate {
  incident: RelatedIncidentItem;
  relationships: RelatedIncidentRelationship[];
}

export interface LogEntry {
  id: string;
  type: string;
  summary: string;
  created_at: string;
  incident: { id: string };
}

export interface EnrichedCandidate extends RelatedIncidentCandidate {
  log_entries: LogEntry[];
  earliest_event: number | null;
  latest_event: number | null;
  overlap_seconds: number;
  has_ml_signal: boolean;
  merge_recommendation: "MERGE_CANDIDATE" | "SEPARATE_TRACK";
}
