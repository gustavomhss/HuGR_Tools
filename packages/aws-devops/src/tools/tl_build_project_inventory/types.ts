// Internal types for build project inventory handler

export interface BuildProjectInventoryResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
