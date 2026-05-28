// Internal types for kinesis stream health handler

export interface StreamHealthSummary {
  name: string;
  status: string;
  shardCount: number;
  retentionHours: number;
  encryptionType: string;
  consumerCount: number;
  hasEnhancedMonitoring: boolean;
}

export interface ShardLagInfo {
  shardId: string;
  behindLatestMs: number;
  iteratorAge: string;
}
