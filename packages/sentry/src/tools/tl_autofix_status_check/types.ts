import type { AutofixStatusCheckParams } from "./schema.js";

export type { AutofixStatusCheckParams };

// ─── API response types ──────────────────────────────────────────

export interface IssueResponse {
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
  assignedTo: { name?: string } | null;
}

export interface AutofixStep {
  id: string;
  title: string;
  status: string;
  completedMessage: string | null;
}

export interface AutofixFix {
  description: string;
  diffs: Array<{ filePath: string; patch: string }>;
}

export interface AutofixResponse {
  autofix?: {
    status: string;
    runId: string;
    steps: AutofixStep[];
    fix: AutofixFix | null;
    errorMessage: string | null;
    createdAt: string;
    updatedAt: string;
  } | null;
}

// ─── Transformation output types ─────────────────────────────────

export interface FinalOutput {
  issueId: string;
  issueTitle: string;
  issueStatus: string;
  issuePriority: string;
  issueCount: string;
  projectName: string;
  assignedTo: string | null;
  autofixPhase: string;
  runId: string | null;
  stepsCompleted: number;
  totalSteps: number;
  steps: AutofixStep[];
  fixFilesChanged: number;
  fixDescription: string | null;
  diffs: Array<{ filePath: string; patch: string }>;
  errorMessage: string | null;
  autofixCreatedAt: string | null;
  autofixUpdatedAt: string | null;
}

// ─── Output section types ─────────────────────────────────────────

export interface IssueContextDetail {
  issueId: string;
  title: string;
  status: string;
  priority: string;
  occurrences: string;
  project: string;
  assignedTo: string;
}

export interface AutofixStatusDetail {
  phase: string;
  runId: string;
  stepsCompleted: string;
  filesChanged: string;
  error: string;
  started: string;
  updated: string;
}

export interface AnalysisStepsRow {
  Step: string;
  Status: string;
  Message: string;
}
