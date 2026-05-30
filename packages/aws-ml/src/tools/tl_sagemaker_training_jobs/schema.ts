import { z } from "zod";

export const SagemakerTrainingJobsInput = z.object({
  job_name: z.string().max(256).optional().describe("Specific training job name for deep inspection."),
  status_filter: z.string().max(4096).optional().describe("Filter by status: InProgress, Completed, Failed, Stopping, Stopped"),
  limit: z.number().optional().default(20).describe("Max training jobs to return (default: 20)"),
});

export type SagemakerTrainingJobsParams = z.infer<typeof SagemakerTrainingJobsInput>;
