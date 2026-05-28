import type { DiscoverQueryValidatorParams } from "./schema.js";

export type { DiscoverQueryValidatorParams };

export interface ProjectInfo {
  id: string;
  slug: string;
  name: string;
  platform: string;
  status: string;
}

export interface DiscoverQueryListItem {
  id: string;
  name: string;
  query: string;
  fields: string[];
  dateCreated: string;
  projects: number[];
}

export interface DiscoverQueryDetail {
  id: string;
  name: string;
  query: string;
  fields: string[];
  groupby?: string[];
  groupBy?: string[];
  orderby?: string;
  dateCreated: string;
  dateUpdated?: string;
  projects: number[];
  createdBy?: { id: string; email: string } | null;
}

export interface ResolvedProject {
  id: string;
  slug: string;
  name: string;
  stale: boolean;
}

export interface EnrichedQuery extends DiscoverQueryListItem {
  groupby: string[];
  orderby: string;
  createdBy: { id: string; email: string } | null;
  dateUpdated: string | null;
  warnings: string[];
}

export interface ValidatedQuery extends EnrichedQuery {
  resolvedProjects: ResolvedProject[];
  field_coverage_pct: number;
  missing_fields: string[];
}

export interface ValidationSummary {
  totalQueried: number;
  totalMatched: number;
  avgFieldCoveragePct: number;
  noGroupbyCount: number;
  emptyFilterCount: number;
  staleProjectCount: number;
  globalMissingFields: string[];
}
