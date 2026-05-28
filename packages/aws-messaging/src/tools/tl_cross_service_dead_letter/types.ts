// Internal types for cross service dead letter handler

export interface CrossServiceDeadLetterResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
