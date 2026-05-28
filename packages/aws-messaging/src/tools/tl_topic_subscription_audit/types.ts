// Internal types for topic subscription audit handler

export interface TopicSubscriptionAuditResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
