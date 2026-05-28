// Internal types for deployment readiness handler

export interface DeploymentReadinessResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
