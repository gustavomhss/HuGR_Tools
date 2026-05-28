// Internal types for security posture audit

export interface SecurityFinding {
  functionName: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  finding: string;
}

export interface SecuritySummary {
  totalFunctions: number;
  withCodeSigning: number;
  withPublicUrl: number;
  deprecatedRuntime: number;
  findings: SecurityFinding[];
}
