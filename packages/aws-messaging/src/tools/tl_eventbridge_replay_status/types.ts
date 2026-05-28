// Internal types for eventbridge replay status handler

export interface EventbridgeReplayStatusResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
