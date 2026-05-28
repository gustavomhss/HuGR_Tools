// Internal types for security group audit

export interface SecurityFinding {
  severity: string;
  groupId: string;
  groupName: string;
  finding: string;
}
