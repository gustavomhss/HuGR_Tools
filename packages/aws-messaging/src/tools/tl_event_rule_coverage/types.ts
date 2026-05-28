// Internal types for event rule coverage handler

export interface EventRuleCoverageResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
