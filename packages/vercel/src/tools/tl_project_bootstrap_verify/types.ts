import type { ProjectBootstrapVerifyParams } from "./schema.js";

export type { ProjectBootstrapVerifyParams };

// ─── Domain types ─────────────────────────────────────────────────

export interface ProjectMeta {
  id: string;
  name: string;
  framework: string | null;
  live: boolean;
  createdAt: number;
  buildCommand: string | null;
  outputDirectory: string | null;
  rootDirectory: string | null;
}

export interface EnvVar {
  id: string;
  key: string;
  target: string[];
  type: string;
}

export interface CoverageRow {
  key: string;
  inDevelopment: boolean;
  inPreview: boolean;
  inProduction: boolean;
  type: string;
  fullyCovered: boolean;
}

export interface DuplicateCheck {
  duplicateRisk: boolean;
  duplicateCount: number;
}

export interface ProjectListItem {
  id: string;
  name: string;
  framework: string | null;
  createdAt: number;
}

// ─── API response shapes ──────────────────────────────────────────

export interface ProjectResponse {
  id: string;
  name: string;
  framework?: string | null;
  live?: boolean;
  createdAt: number;
  buildCommand?: string | null;
  outputDirectory?: string | null;
  rootDirectory?: string | null;
}

export interface EnvVarsResponse {
  envs: Array<{
    id: string;
    key: string;
    value?: string;
    target?: string[] | null;
    type: string;
    createdAt?: number;
  }>;
}

export interface ProjectsListResponse {
  projects: ProjectListItem[];
}

export interface EnvVarDetail {
  id: string;
  key: string;
  value: string;
  target: string[];
  type: string;
  createdAt: number;
}
