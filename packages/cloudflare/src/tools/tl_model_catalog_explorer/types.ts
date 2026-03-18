import type { ModelCatalogExplorerParams } from "./schema.js";

// Re-export params type
export type { ModelCatalogExplorerParams };

// ─── API response shapes ──────────────────────────────────────────

export interface ModelProperty {
  property_id: string;
  value: string;
}

export interface ModelResult {
  name: string;
  task: { name: string };
  description: string;
  tags: string[];
  properties: ModelProperty[];
}

export interface FinetuneResult {
  id: string;
  model: string;
  name: string;
  description: string;
  created_at: string;
  modified_at: string;
}

// ─── Enriched intermediate type ──────────────────────────────────

export interface EnrichedModel extends ModelResult {
  finetunes: FinetuneResult[];
}

