// Internal types for stack drift detection handler

export interface DriftSummary {
  stackName: string;
  driftStatus: string;
  driftedResources: number;
  totalResources: number;
  detectionStatus: string;
  timestamp: string;
}

export interface DriftedResource {
  logicalId: string;
  resourceType: string;
  driftStatus: string;
  propertyDiffs: number;
}
