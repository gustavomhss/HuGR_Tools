// Internal types for deployment health handler

export interface DeploymentHealthResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
