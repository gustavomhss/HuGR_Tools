import type { EdgeConfigInvestigationParams } from "./schema.js";

export type { EdgeConfigInvestigationParams };

// ─── API response shapes ──────────────────────────────────────────

export interface EdgeConfigItem {
  id: string;
  slug: string;
  teamId: string;
  itemCount: number;
  digest: string;
  createdAt: number;
  updatedAt: number;
}

export interface EdgeConfigDetail extends EdgeConfigItem {
  lastUpdatedIso: string;
  ageMs: number;
}

export interface ProjectRaw {
  id: string;
  name: string;
  framework: string | null;
  teamId: string;
  live: boolean;
  createdAt: number;
  updatedAt: number;
}

// ─── Transformed types ────────────────────────────────────────────

export interface ProjectItem {
  id: string;
  name: string;
  framework: string;
  status: string;
  createdAt: number;
}

// ─── Mode insight types (t4) ──────────────────────────────────────

export interface RollbackInsight {
  mode: "rollback";
  lastUpdatedIso: string;
  ageMs: number;
  verdict: string;
}

export interface PropagationInsight {
  mode: "propagation";
  digest: string;
  itemCount: number;
  summary: string;
}

export interface TokenRotationInsight {
  mode: "token_rotation";
  warning: string;
  recommendation: string;
}

export type ModeInsight = RollbackInsight | PropagationInsight | TokenRotationInsight;
