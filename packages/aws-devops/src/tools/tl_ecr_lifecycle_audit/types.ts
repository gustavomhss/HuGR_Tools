// Internal types for ecr lifecycle audit handler

export interface EcrLifecycleAuditResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
