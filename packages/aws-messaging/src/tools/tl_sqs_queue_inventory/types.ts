// Internal types for sqs queue inventory handler

export interface SqsQueueInventoryResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
