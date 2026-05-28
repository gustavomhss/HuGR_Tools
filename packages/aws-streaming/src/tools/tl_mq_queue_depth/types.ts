// Internal types for Amazon MQ queue depth handler

export interface QueueDepthSummary {
  brokerName: string;
  engineType: string;
  queues: QueueInfo[];
}

export interface QueueInfo {
  name: string;
  messageCount: number;
  consumerCount: number;
}
