// Internal types for cold start diagnosis

export interface ColdStartRisk {
  name: string;
  runtime: string;
  memory: number;
  codeSize: number;
  hasVpc: boolean;
  layerCount: number;
  hasProvisioned: boolean;
  packageType: string;
  riskLevel: "HIGH" | "MEDIUM" | "LOW";
  riskFactors: string[];
}
