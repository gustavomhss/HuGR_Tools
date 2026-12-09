import type { DeployRegressionReportParams } from "./schema.js";

export type { DeployRegressionReportParams };

export interface ReleaseResponse {
  version: string;
  shortVersion: string;
  dateCreated: string;
  dateReleased: string | null;
  lastCommit: {
    id: string;
    message: string;
    dateCreated: string;
    author: { name: string };
  } | null;
  projects: Array<{ id: string; slug: string; name: string }>;
  newGroups: number;
}

export interface DeployRecord {
  id: string;
  environment: string;
  dateStarted: string;
  dateFinished: string;
  name: string;
}

export interface IssueRecord {
  id: string;
  title: string;
  culprit: string;
  status: string;
  priority: string;
  firstSeen: string;
  lastSeen: string;
  count: string;
  project: { id: string; slug: string };
  assignedTo: object | null;
  firstRelease: { version: string } | null;
  /** Distinct users affected (present on Sentry issue list items). */
  userCount?: number;
}

export interface TopIssueDetail {
  id: string;
  title: string;
  culprit: string;
  permalink: string;
  assignedTo: object | null;
  metadata: { value: string; type: string } | null;
  lastRelease: { version: string } | null;
}

export interface DeployWindow {
  deployEnvironment: string;
  deployDateStarted: string;
  deployDateFinished: string;
}

export interface DeploySummary {
  version: string;
  shortVersion: string;
  commitSha: string;
  commitMessage: string;
  commitAuthor: string;
  dateCreated: string;
  deployEnvironment: string | null;
  deployDateStarted: string | null;
  deployDateFinished: string | null;
}

export interface RegressionIssue extends IssueRecord {
  rank: number;
  permalink?: string;
  errorType?: string | null;
  errorValue?: string | null;
}
