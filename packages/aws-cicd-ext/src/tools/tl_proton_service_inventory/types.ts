// Internal types for Proton service inventory handler

export interface ProtonServiceInventoryResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
