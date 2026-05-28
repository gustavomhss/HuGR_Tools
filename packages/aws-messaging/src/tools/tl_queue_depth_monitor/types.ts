// Internal types for queue depth monitor handler

export interface QueueDepthMonitorResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
