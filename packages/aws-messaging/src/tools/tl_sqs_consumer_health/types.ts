// Internal types for sqs consumer health handler

export interface SqsConsumerHealthResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
