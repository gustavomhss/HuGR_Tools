export interface UserRiskRow {
  userName: string;
  mfaEnabled: boolean;
  accessKeyCount: number;
  oldestKeyAgeDays: number;
  unusedKeyPresent: boolean;
  riskLevel: "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";
}
