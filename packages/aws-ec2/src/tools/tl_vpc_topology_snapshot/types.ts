// Internal types for VPC topology snapshot

export interface VpcSummary {
  id: string;
  cidr: string;
  isDefault: boolean;
  state: string;
  subnetCount: number;
  routeTableCount: number;
  igwAttached: boolean;
}
