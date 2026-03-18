import type { DlpComplianceMappingParams } from "./schema.js";

export type { DlpComplianceMappingParams };

// ─── API response shapes ──────────────────────────────────────────

export interface DlpProfileEntry {
  id: string;
  name: string;
  enabled: boolean;
  type: string;
  pattern?: {
    regex: string;
    validation: string;
  };
}

export interface DlpProfileListItem {
  id: string;
  name: string;
  description: string;
  type: string;
  entries: DlpProfileEntry[];
  created_at: string;
  updated_at: string;
  relevant?: boolean;
}

export interface DlpProfileDetail extends DlpProfileListItem {
  context_awareness?: {
    enabled: boolean;
    skip: { files: boolean };
  };
}

export interface DlpEntry {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  profile_id: string | null;
  pattern: {
    regex: string;
    validation: string;
  };
  created_at: string;
  updated_at: string;
  relevant?: boolean;
}

export interface GatewayRule {
  id: string;
  name: string;
  description: string;
  action: string;
  enabled: boolean;
  precedence: number;
  filters: string[];
  rule_settings: Record<string, unknown>;
  traffic: string;
  created_at: string;
  updated_at: string;
}

// ─── Intermediate transformation types ───────────────────────────

export interface EntryLandscape {
  predefined: DlpEntry[];
  custom: DlpEntry[];
  integration: DlpEntry[];
  other: DlpEntry[];
}

export interface GapAnalysis {
  coveredEntryIds: string[];
  uncoveredPredefined: DlpEntry[];
  reusableCustomEntries: DlpEntry[];
  availableAttachmentPoints: number;
  relevantProfileCount: number;
  needsNewProfile: boolean;
}

