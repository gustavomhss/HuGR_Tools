// Internal types for EKS cluster status
export interface EksClusterSummary {
  name: string;
  status: string;
  version: string;
  platformVersion: string;
  endpoint: string;
  roleArn: string;
  vpcId: string;
  subnets: number;
  securityGroups: number;
  publicAccess: boolean;
  privateAccess: boolean;
  encryptionEnabled: boolean;
}
