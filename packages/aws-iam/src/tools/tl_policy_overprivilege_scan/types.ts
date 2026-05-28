export interface OverprivilegeFinding {
  policyName: string;
  policyArn: string;
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  finding: string;
}
