import type { IssueTriageAndForensicsParams } from "./schema.js";

export type { IssueTriageAndForensicsParams };

// ─── API response shapes ─────────────────────────────────────────

export interface IssueProject {
  id: string;
  slug: string;
  name: string;
}

export interface IssueListItem {
  id: string;
  title: string;
  status: string;
  priority: string;
  firstSeen: string;
  lastSeen: string;
  count: string;
  culprit: string;
  assignee: { name?: string; email?: string } | null;
  project: IssueProject;
}

export interface IssueDetailResponse {
  id: string;
  title: string;
  status: string;
  priority: string;
  firstSeen: string;
  lastSeen: string;
  count: string;
  culprit: string;
  assignee: { name?: string; email?: string } | null;
  project: IssueProject;
  firstRelease: { version: string } | null;
  lastRelease: { version: string } | null;
  tags: Array<{ key: string; topValues?: Array<{ value: string }> }>;
  /** Distinct users affected (Sentry returns it on issue detail). */
  userCount?: number;
  level?: string;
  /** Event-count histograms keyed by period, e.g. { "24h": [[unixSec, count], ...] }. */
  stats?: Record<string, Array<[number, number]>>;
}

export interface EventListItem {
  id: string;
  eventID: string;
  timestamp: string;
  platform: string;
  type: string;
}

export interface StackFrame {
  filename: string;
  function: string;
  lineno: number;
  vars: Record<string, unknown> | null;
}

export interface Breadcrumb {
  timestamp: string;
  category: string;
  message: string;
  level: string;
}

export interface ForensicsData {
  eventID: string;
  timestamp: string;
  exception_type: string | null;
  exception_value: string | null;
  frames: StackFrame[];
  breadcrumbs: Breadcrumb[];
  request: { url: string; method: string } | null;
  user: { id: string; email: string | null } | null;
}

// ─── Transformed types ───────────────────────────────────────────

export interface IssueDetail {
  id: string;
  title: string;
  status: string;
  priority: string;
  firstSeen: string;
  lastSeen: string;
  count: string;
  culprit: string;
  assignee: string;
  project: IssueProject;
  firstRelease: string | null;
  lastRelease: string | null;
  tags: Array<{ key: string; value: string }>;
}
