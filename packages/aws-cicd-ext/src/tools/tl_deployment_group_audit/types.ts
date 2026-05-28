// Internal types for deployment group audit handler

export interface DeploymentGroupAuditResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
