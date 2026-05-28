// Internal types for SageMaker pipeline status handler

export interface PipelineRow {
  name: string;
  status: string;
  creationTime: string;
  lastExecutionTime: string;
}

export interface PipelineExecutionRow {
  executionId: string;
  status: string;
  startTime: string;
  endTime: string;
}
