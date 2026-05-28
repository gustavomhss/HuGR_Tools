// Internal types for EMR cluster health

export interface ClusterRow {
  id: string;
  name: string;
  state: string;
  releaseLabel: string;
  instanceCount: number;
  normalizedHours: string;
  autoTerminate: boolean;
}
