import { z } from "zod";

export const BackupJobStatusInput = z.object({
  state_filter: z.string().optional().describe("Filter by state: CREATED, PENDING, RUNNING, ABORTING, ABORTED, COMPLETED, FAILED, EXPIRED"),
  resource_type: z.string().optional().describe("Filter by resource type (e.g., EBS, RDS, DynamoDB, EFS, S3)"),
  limit: z.number().optional().default(20).describe("Max jobs to return (default: 20)"),
});

export type BackupJobStatusParams = z.infer<typeof BackupJobStatusInput>;
