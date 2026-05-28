import type { ErrorBacklogOverviewParams } from "./schema.js";

export type { ErrorBacklogOverviewParams };

export interface IssueResponse {
  id: string;
  title: string;
  status: string;
  priority: string;
  firstSeen: string;
  lastSeen: string;
  count: string;
  assignee: { name: string; type: string } | null;
  project: { id: string; slug: string; name: string };
}

export interface EnrichedIssue extends IssueResponse {
  staleDays: number;
  isStale: boolean;
  hasOwner: boolean;
}

export interface BacklogSummary {
  totalP1: number;
  totalP2: number;
  staleCount: number;
  unassignedCount: number;
}
