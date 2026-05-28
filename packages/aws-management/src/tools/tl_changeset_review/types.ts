// Internal types for changeset review handler

export interface ChangesetSummary {
  name: string;
  status: string;
  executionStatus: string;
  description: string;
  createdAt: string;
  changesCount: number;
}

export interface ChangeDetail {
  action: string;
  logicalId: string;
  resourceType: string;
  replacement: string;
  scope: string[];
}
