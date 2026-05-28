// Internal types for SageMaker training jobs handler

export interface TrainingJobRow {
  name: string;
  status: string;
  instanceType: string;
  instanceCount: number;
  durationMinutes: number;
  creationTime: string;
}
