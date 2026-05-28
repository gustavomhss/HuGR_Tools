// Internal types for EKS nodegroup health
export interface NodegroupHealthRow {
  name: string;
  status: string;
  desired: number;
  min: number;
  max: number;
  amiType: string;
  instanceTypes: string;
  capacityType: string;
  healthIssues: number;
}
