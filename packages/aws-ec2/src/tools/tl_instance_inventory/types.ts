// Internal types for instance inventory handler

export interface InstanceRow {
  id: string;
  name: string;
  type: string;
  state: string;
  az: string;
  privateIp: string;
  publicIp: string;
  vpcId: string;
  launchTime: string;
}
