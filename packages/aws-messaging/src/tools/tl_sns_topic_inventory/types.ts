// Internal types for sns topic inventory handler

export interface SnsTopicInventoryResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
