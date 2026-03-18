import type { RfiScopingParams } from "./schema.js";

export type { RfiScopingParams };

// ─── API response types ──────────────────────────────────────────

export interface CloudforceOneEvent {
  id: string;
  name: string;
  description: string;
  category: string;
  attacker: string;
  dataset_id: string;
  created: string;
  updated: string;
  tags: string[];
}

export interface CloudforceOneRfi {
  id: string;
  title: string;
  summary: string;
  status: string;
  priority: string;
  request_type: string;
  created: string;
  updated: string;
}

export interface RequestType {
  id: string;
  name: string;
  description: string;
}

export interface PriorityLevel {
  id: string;
  name: string;
  description: string;
}

export interface RfiConstants {
  request_types?: string[];
  priority_levels?: PriorityLevel[];
  statuses?: string[];
}

export interface EventsResponse {
  result: CloudforceOneEvent[];
  result_info: { page: number; per_page: number; count: number; total_count: number };
}

export interface RfiSearchResponse {
  result: CloudforceOneRfi[];
  result_info: { page: number; per_page: number; count: number; total_count: number };
}

export interface RequestTypesResponse {
  result: RequestType[];
}

export interface ConstantsResponse {
  result: RfiConstants;
}

// ─── Derived / computed types ────────────────────────────────────

export interface CoverageAnalysis {
  covered_categories: string[];
  gap_indicator: boolean;
  event_count: number;
}
