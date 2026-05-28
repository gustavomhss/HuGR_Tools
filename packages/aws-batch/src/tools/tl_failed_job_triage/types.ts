export interface FailedJobSummary {
  jobId: string;
  jobName: string;
  reason: string;
  exitCode: number;
  createdAt: number;
}
