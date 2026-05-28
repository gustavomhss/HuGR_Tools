// Internal types for SageMaker feature store handler

export interface FeatureGroupRow {
  name: string;
  status: string;
  creationTime: string;
  offlineStoreStatus: string;
  onlineStoreEnabled: boolean;
}
