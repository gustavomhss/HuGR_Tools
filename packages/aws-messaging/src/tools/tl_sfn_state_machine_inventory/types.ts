// Internal types for sfn state machine inventory handler

export interface SfnStateMachineInventoryResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
