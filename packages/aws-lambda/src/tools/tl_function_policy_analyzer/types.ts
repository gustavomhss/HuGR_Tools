// Internal types for function policy analyzer

export interface PolicyStatement {
  sid: string;
  effect: string;
  principal: string;
  action: string;
  condition: string;
}

export interface PolicyRisk {
  severity: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
  description: string;
}
