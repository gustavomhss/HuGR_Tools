// Internal types for elb listener rule audit handler

export interface ElbListenerRuleAuditResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
