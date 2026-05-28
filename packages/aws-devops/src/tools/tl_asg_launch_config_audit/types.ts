// Internal types for asg launch config audit handler

export interface AsgLaunchConfigAuditResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
