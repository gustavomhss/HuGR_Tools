// Internal types for IAM user detail
export interface UserPolicyRow {
  policyName: string;
  type: string; // "inline" | "attached"
  arn?: string;
}
