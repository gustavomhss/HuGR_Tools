export interface KeyRotationRow {
  userName: string;
  keyId: string;
  status: string;
  ageDays: number;
  lastUsedDays: number | null;
  compliance: "OK" | "WARN" | "OVERDUE" | "UNUSED";
}
