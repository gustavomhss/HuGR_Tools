import type { StandardsComplianceReportParams } from "./schema.js";

export type { StandardsComplianceReportParams };

// ─── API response shapes ─────────────────────────────────────────

export interface StandardItem {
  id: string;
  name: string;
  description: string;
  resource_type: string;
  active: boolean;
  pass_score: number;
}

export interface ScoreStandard {
  id: string;
  name: string;
  active: boolean;
  pass_score: number;
  score: number;
  status: string;
}

export interface ScoreItem {
  resource_id: string;
  resource_name: string;
  score: { passing: number; total: number };
  standards: ScoreStandard[];
}

export interface ServiceTeam {
  id: string;
  summary: string;
}

export interface ServiceMeta {
  id: string;
  name: string;
  status: string;
  teams: ServiceTeam[];
}

export interface TeamItem {
  id: string;
  name: string;
  description: string;
}

// ─── API response envelopes ──────────────────────────────────────

export interface StandardsApiResponse {
  standards: StandardItem[];
}

export interface ScoresApiResponse {
  scores: ScoreItem[];
}

export interface ServicesApiResponse {
  services: ServiceMeta[];
}

export interface TeamsApiResponse {
  teams: TeamItem[];
}

// ─── Transformed / computed types ───────────────────────────────

export interface ScoredService {
  resource_id: string;
  service_name: string;
  team_names: string[];
  score: { passing: number; total: number };
  standards: ScoreStandard[];
  compliance_pct: number;
  is_compliant: boolean;
  failing_standards: ScoreStandard[];
}
