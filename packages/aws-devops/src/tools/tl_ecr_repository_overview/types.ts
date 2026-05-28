// Internal types for ecr repository overview handler

export interface EcrRepositoryOverviewResult {
  summary: string;
  itemCount: number;
  details: Record<string, unknown>[];
}
