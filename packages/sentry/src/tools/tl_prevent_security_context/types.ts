import type { PreventSecurityContextParams } from "./schema.js";

export type { PreventSecurityContextParams };

export interface IntegrationItem {
  id: string;
  name: string;
  provider: { key: string; name: string };
  status: string;
  dateCreated: string;
}

export interface FindingResponse {
  id: string;
  type: string;
  severity: string;
  status: string;
  owner: string;
  repository: string;
  commitSha: string;
  filePath: string;
  lineNumber: number;
  exposure: string;
}

export interface RepoListItem {
  id: string;
  name: string;
  owner: string;
  status: string;
  lastSyncAt: string;
}

export interface RepoResponse {
  id: string;
  name: string;
  owner: string;
  status: string;
  lastSyncAt: string;
  scanEnabled: boolean;
  visibility: string;
}

export interface FindingItem {
  id: string;
  type: string;
  severity: string;
  status: string;
  commitSha: string;
  filePath: string;
  exposure: string;
  createdAt: string;
}

export interface FindingContext {
  findingId: string;
  secretType: string;
  severity: string;
  status: string;
  owner: string;
  repository: string;
  commitSha: string;
  filePath: string;
  lineNumber: number;
  exposureType: string;
}

export interface RepoProfile {
  id: string;
  name: string;
  owner: string;
  status: string;
  lastSyncAt: string;
  scanEnabled: boolean;
  mode: string;
  visibilityLabel: string;
  findingContext: FindingContext | null;
}

export interface FindingsSummary {
  total: number;
  critical_count: number;
  high_count: number;
  medium_count: number;
  low_count: number;
  info_count: number;
  unresolved_count: number;
  oldest_unresolved_date: string | null;
}

export interface RiskAssessment {
  blast_radius: string;
  exposure_risk: string;
  recommended_actions: string[];
}

export interface VcsHealthResult {
  vcsIntegrations: IntegrationItem[];
  vcsHealthOk: boolean;
}
