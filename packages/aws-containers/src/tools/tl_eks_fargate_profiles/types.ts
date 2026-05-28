// Internal types for EKS Fargate profiles
export interface FargateProfileRow {
  name: string;
  status: string;
  podExecutionRoleArn: string;
  subnets: number;
  selectors: number;
}
