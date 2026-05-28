// Internal types for trusted advisor checks handler

export interface CheckSummary {
  id: string;
  name: string;
  category: string;
  description: string;
  status: string;
  flaggedResources: number;
  estimatedSavings: number;
}
