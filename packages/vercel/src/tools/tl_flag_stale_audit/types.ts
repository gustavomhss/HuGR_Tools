import type { FlagStaleAuditParams } from "./schema.js";

export type { FlagStaleAuditParams };

// ─── API response shapes ──────────────────────────────────────────

export interface ProjectItem {
  id: string;
  name: string;
  framework: string | null;
  live: boolean | null;
}

export interface ProjectsResponse {
  projects: ProjectItem[];
  pagination: { count: number; next: string | null };
}

export interface FlagItem {
  id: string;
  slug: string;
  enabled: boolean;
  createdAt: string;
  projectId: string;
}

export interface FlagsResponse {
  flags?: FlagItem[];
  items?: FlagItem[];
}

export interface FlagDetailResponse {
  id: string;
  slug: string;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  description: string;
  projectId: string;
  rules: unknown[];
  variants: unknown[];
}

export interface FlagEvaluationEntry {
  flagId: string;
  evaluationCount: number;
  lastEvaluatedAt: string | null;
}

export interface FlagAnalyticsResponse {
  flagEvaluations: FlagEvaluationEntry[];
}

// ─── Transformation intermediates ─────────────────────────────────

export interface EnrichedFlag {
  id: string;
  slug: string;
  enabled: boolean;
  createdAt: string;
  projectId: string;
  projectName: string;
  ageDays: number;
  updatedAt: string | null;
  description: string | null;
  evaluationCount: number | null;
  lastEvaluatedAt: string | null;
}

export interface ProjectSummaryRow {
  projectId: string;
  projectName: string;
  staleCount: number;
  totalFlagCount: number;
  staleRatioPct: number;
}
