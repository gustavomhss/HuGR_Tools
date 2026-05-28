// Internal types for ssm maintenance windows handler

export interface SsmMaintenanceWindowsResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
