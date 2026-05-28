import type { ReleaseRegressionAnalysisParams } from "./schema.js";

export type { ReleaseRegressionAnalysisParams };

export interface ReleaseResponse {
  version: string;
  shortVersion: string;
  dateCreated: string;
  dateReleased: string | null;
  newGroups: number;
  projects: Array<{ id: string; name: string; slug: string }>;
  lastCommit: {
    id: string;
    message: string;
    author: { name: string; email: string };
  } | null;
}

export interface IssueItem {
  id: string;
  title: string;
  status: string;
  priority: string;
  firstSeen: string;
  lastSeen: string;
  count: string;
  userCount?: number;
  isUnhandled?: boolean;
  project: { id: string; name: string; slug: string };
  assignedTo?: { name: string } | null;
}

export interface RegressionDelta {
  newCount: number;
  resolvedCount: number;
  netDelta: number;
  verdict: "GO" | "NEUTRAL" | "NO_GO";
  verdictReason: string;
  resolvedUnavailable: boolean;
}
