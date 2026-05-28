import type { RouteConfigInspectorParams } from "./schema.js";

export type { RouteConfigInspectorParams };

// ─── API Response Types ───────────────────────────────────────────

export interface ProjectResponse {
  id: string;
  name: string;
  framework: string;
  live: boolean;
  createdAt: number;
}

export interface ProjectRoute {
  id: string;
  projectId: string;
  src: string | null;
  dest: string | null;
  type: string | null;
  status: number | null;
  headers: Record<string, string> | null;
  methods: string[] | null;
}

export interface RouteDetail extends ProjectRoute {
  has: Record<string, unknown> | null;
  missing: string[] | null;
}

// ─── Transformed / Internal Types ────────────────────────────────

export interface ProjectMeta {
  id: string;
  name: string;
  framework: string;
  live: boolean;
  createdAt: string; // ISO 8601, converted from epoch milliseconds
}

export interface RoutesByType {
  redirect: ProjectRoute[];
  rewrite: ProjectRoute[];
  header: ProjectRoute[];
  none: ProjectRoute[];
  other: ProjectRoute[];
}

export interface DiagnosticFlags {
  circularCount: number;
  missingDestCount: number;
  invalidStatusCount: number;
  flaggedRouteIds: string[];
}

// ─── Output Types ─────────────────────────────────────────────────

export interface EnrichedRoute {
  id: string;
  projectId: string;
  src: string | null;
  dest: string | null;
  type: string | null;
  status: number | null;
  headers: Record<string, string> | null;
  methods: string[] | null;
  has?: Record<string, unknown> | null;
  missing?: string[] | null;
  flags: string[];
}
