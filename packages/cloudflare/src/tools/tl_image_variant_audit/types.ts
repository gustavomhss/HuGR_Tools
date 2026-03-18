import type { ImageVariantAuditParams } from "./schema.js";

// Re-export params type
export type { ImageVariantAuditParams };

export interface VariantEntry {
  id: string;
  fit: string;
  width: number;
  height: number;
  metadata: string;
  neverRequireSignedURLs: boolean;
}

export interface ConflictEntry {
  proposed_name: string;
  conflict: boolean;
  status: "CONFLICT" | "AVAILABLE";
}

export interface CapacityProjection {
  current: number | null;
  allowed: number | null;
  remaining: number | null;
  projectedAfterRollout: number | null;
  capacitySufficient: boolean | null;
  statsUnavailable: boolean;
}

export interface ProposedDimension {
  name: string;
  width: number;
  height: number;
  fit: string;
}

