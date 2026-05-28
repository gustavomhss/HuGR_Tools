// Internal types for Amazon MQ broker health handler

export interface MqBrokerSummary {
  id: string;
  name: string;
  engineType: string;
  engineVersion: string;
  brokerState: string;
  deploymentMode: string;
  instanceType: string;
  publiclyAccessible: boolean;
}

export interface MqBrokerDetail extends MqBrokerSummary {
  endpoints: string[];
  pendingEngineVersion: string | null;
  autoMinorVersionUpgrade: boolean;
  maintenanceWindow: string;
  storageType: string;
  authStrategy: string;
}
