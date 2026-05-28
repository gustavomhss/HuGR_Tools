import type { PreDeployBaselineSnapshotParams } from "./schema.js";

export type { PreDeployBaselineSnapshotParams };

export interface ProjectResult {
  id: string;
  slug: string;
  name: string;
  platform: string;
  status: string;
  dateCreated: string;
}

export interface IssueResult {
  id: string;
  title: string;
  status: string;
  priority: string;
  firstSeen: string;
  lastSeen: string;
  count: string;
  project: {
    id: string;
    slug: string;
    name: string;
  };
}

export interface BaselineRow {
  slug: string;
  name: string;
  id: string;
  issue_count: number;
  snapshot_at: string;
}
