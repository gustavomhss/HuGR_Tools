// Internal types for ECS task failure triage
export interface FailedTaskRow {
  taskId: string;
  taskDefinition: string;
  stoppedReason: string;
  stopCode: string;
  containerExitCodes: string;
  stoppedAt: string;
}
