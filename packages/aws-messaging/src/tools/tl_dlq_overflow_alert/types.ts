// Internal types for dlq overflow alert handler

export interface DlqOverflowAlertResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
