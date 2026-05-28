import type { ExternalLinkGovernanceParams } from "./schema.js";

export type { ExternalLinkGovernanceParams };

export interface IssueItem {
  id: string;
  title: string;
  status: string;
  priority: string;
  firstSeen: string;
  lastSeen: string;
  count: string;
  project: { id: string; slug: string; name: string };
}

export interface AppInstallation {
  uuid: string;
  status: string;
  app: {
    slug: string;
    name: string;
    status: string;
    scopes: string[];
  };
  organization: { slug: string };
}

export interface ExternalIssueItem {
  id: string;
  serviceType: string;
  displayName: string;
  webUrl: string;
}

export interface EnrichedIssue extends IssueItem {
  externalLinks: ExternalIssueItem[];
}

export interface AppStat {
  appName: string;
  appSlug: string;
  installationStatus: string;
  scopes: string[];
  issuesLinkedViaApp: number;
}

export interface GovernanceStats {
  totalIssues: number;
  linkedCount: number;
  unlinkedCount: number;
  linkageCoverage: number;
  perAppStats: AppStat[];
}
