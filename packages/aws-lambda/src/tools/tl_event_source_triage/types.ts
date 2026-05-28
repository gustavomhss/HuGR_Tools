// Internal types for event source triage

export interface EventSourceSummary {
  uuid: string;
  sourceArn: string;
  sourceType: string;
  functionArn: string;
  state: string;
  lastResult: string;
  batchSize: number;
  parallelization: number;
  maxRetries: number;
  hasDestination: boolean;
}
