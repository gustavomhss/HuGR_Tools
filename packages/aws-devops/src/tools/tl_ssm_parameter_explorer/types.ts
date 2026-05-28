// Internal types for ssm parameter explorer handler

export interface SsmParameterExplorerResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
