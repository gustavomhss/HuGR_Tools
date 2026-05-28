import type { IncidentHealthSnapshotParams } from "./schema.js";

export type { IncidentHealthSnapshotParams };

// ─── API Response Shapes ──────────────────────────────────────────

export interface StatusDashboard {
  id: string;
  name: string;
  url_slug: string;
  updated_at: string;
}

export interface StatusDashboardResponse {
  status_dashboard: StatusDashboard;
}

export interface ServiceImpact {
  id: string;
  name: string;
  type: string;
  status: string;
  additional_fields: { status_score: number };
}

export interface ServiceImpactsResponse {
  service_impacts: ServiceImpact[];
}

export interface BusinessService {
  id: string;
  name: string;
  description: string;
  point_of_contact: string;
  team: { id: string };
  status: string;
}

export interface BusinessServicesResponse {
  business_services: BusinessService[];
}

export interface ServiceDependencyRelationship {
  supporting_service: { id: string; type: string; summary: string };
  dependent_service: { id: string; type: string; summary: string };
}

export interface ServiceDependenciesResponse {
  relationships: ServiceDependencyRelationship[];
}

// ─── Intermediate / Transformed Types ────────────────────────────

export interface AnnotatedBizService {
  id: string;
  name: string;
  description: string;
  point_of_contact: string;
  team_id: string;
  status: string;
  status_score: number | null;
}

export interface DependencyEntry {
  supporting_service_id: string;
  supporting_service_name: string;
  supporting_service_type: string;
  dependent_service_id: string;
}

export interface BizServiceWithDeps extends AnnotatedBizService {
  dependencies: DependencyEntry[];
}

// ─── Mode Result (discriminated union) ───────────────────────────

export type BlastRadiusResult = {
  mode: "BLAST_RADIUS";
  impacted_biz_count: number;
  impacted_tech_count: number;
  severity: "CRITICAL" | "HIGH" | "NOMINAL";
};

export type RecoveryResult = {
  mode: "RECOVERY_VERIFICATION";
  recovered_count: number;
  still_impacted_count: number;
  recovery_pct: number;
  still_impacted_names: string[];
};

export type ModeResult = BlastRadiusResult | RecoveryResult;
