// Internal types for elb security policy audit handler

export interface ElbSecurityPolicyAuditResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
