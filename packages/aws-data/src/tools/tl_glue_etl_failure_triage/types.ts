// Internal types for Glue ETL failure triage

export interface FailedRunRow {
  runId: string;
  startedOn: string;
  executionTime: string;
  errorMessage: string;
  attempt: number;
}
