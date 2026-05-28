// Internal types for build environment audit handler

export interface BuildEnvironmentAuditResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
