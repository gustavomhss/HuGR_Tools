// Internal types for MSK broker status handler

export interface BrokerNodeSummary {
  brokerId: number;
  clientSubnet: string;
  clientVpcIp: string;
  storageGB: number;
  attachedENIs: string[];
}
