export interface ScalingReviewSummary {
  tableName: string;
  billingMode: string;
  autoScalingEnabled: boolean;
  readTarget: number;
  writeTarget: number;
}
