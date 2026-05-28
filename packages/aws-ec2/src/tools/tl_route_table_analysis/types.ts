export interface RouteTableRow {
  id: string;
  name: string;
  vpcId: string;
  isMain: boolean;
  subnetCount: number;
  routeCount: number;
}
