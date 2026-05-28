// Internal types for stack failure triage handler

export interface FailedStackSummary {
  name: string;
  status: string;
  reason: string;
  failedResources: FailedResource[];
  rollbackReason: string;
}

export interface FailedResource {
  logicalId: string;
  type: string;
  status: string;
  statusReason: string;
}
