import type { DrainPipelineAuditParams } from "./schema.js";

export type { DrainPipelineAuditParams };

// ─── API response shapes ──────────────────────────────────────────

export interface LogDrainItem {
  id: string;
  url: string;
  sources: string[];
  status: string;
  teamId: string;
  createdAt: number;
  name: string;
  projectIds: string[];
}

export interface GenericDrainItem {
  id: string;
  url: string;
  type: string;
  teamId: string;
  createdAt: number;
  status?: string;
}

export interface LogDrainDetail {
  id: string;
  url: string;
  sources: string[];
  status: string;
  teamId: string;
  createdAt: number;
  name: string;
  projectIds: string[];
  secret?: string | null;
  headers?: Record<string, unknown> | null;
}

// ─── Normalized / intermediate shapes ────────────────────────────

export interface NormalizedDrain {
  id: string;
  url: string;
  name: string;
  drainKind: "log-drain" | "generic-drain";
  status: string;
  createdAt: number;
  teamId: string;
  sources: string[];
  projectIds: string[];
  type?: string;
  secret?: string | null;
  headers?: string | null;
}

export interface AnnotatedDrain extends NormalizedDrain {
  daysOld: number;
  isStale: boolean;
}
