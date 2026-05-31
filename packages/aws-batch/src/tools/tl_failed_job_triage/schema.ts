import { z } from "zod";

export const FailedJobTriageInput = z.object({
  job_queue: z.string().max(1024).describe("Name or ARN of the AWS Batch job queue to inspect for FAILED jobs (e.g. my-job-queue or arn:aws:batch:us-east-1:123456789012:job-queue/my-queue)"),
  limit: z.number().int().min(1).max(100).optional().describe("Maximum number of failed jobs to return (1-100, default 20)"),
});

export type FailedJobTriageParams = z.infer<typeof FailedJobTriageInput>;
