export interface SubnetRow {
  id: string;
  name: string;
  cidr: string;
  az: string;
  available: number;
  isPublic: boolean;
  vpcId: string;
}
