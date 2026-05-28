// Internal types for EMR step failure triage

export interface StepRow {
  stepId: string;
  name: string;
  state: string;
  actionOnFailure: string;
  createdAt: string;
  failureReason: string;
}
