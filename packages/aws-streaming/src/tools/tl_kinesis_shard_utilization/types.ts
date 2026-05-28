// Internal types for kinesis shard utilization handler

export interface ShardUtilization {
  shardId: string;
  parentShardId: string | null;
  hashKeyRange: { start: string; end: string };
  sequenceNumberRange: { start: string; end: string | null };
  isOpen: boolean;
}

export interface ShardMetricsSummary {
  totalShards: number;
  openShards: number;
  closedShards: number;
}
