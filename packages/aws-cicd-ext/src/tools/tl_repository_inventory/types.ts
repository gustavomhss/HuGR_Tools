// Internal types for repository inventory handler

export interface RepositoryInventoryResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
