// Internal types for MSK cluster health handler

export interface ClusterHealthSummary {
  name: string;
  arn: string;
  state: string;
  kafkaVersion: string;
  brokerCount: number;
  brokerType: string;
  storagePerBrokerGB: number;
  encryptionInTransit: string;
  encryptionAtRest: boolean;
}

export interface ClusterRisk {
  level: "low" | "medium" | "high";
  message: string;
}
