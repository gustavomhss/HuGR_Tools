// Internal types for ssm fleet compliance handler

export interface SsmFleetComplianceResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
