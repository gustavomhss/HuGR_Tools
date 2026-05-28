// Internal types for trusted advisor recommendations handler

export interface RecommendationDetail {
  checkName: string;
  status: string;
  flaggedResources: FlaggedResource[];
  estimatedSavings: number;
}

export interface FlaggedResource {
  resourceId: string;
  region: string;
  status: string;
  metadata: string[];
}
