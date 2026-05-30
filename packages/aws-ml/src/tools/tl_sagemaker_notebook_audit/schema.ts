import { z } from "zod";

export const SagemakerNotebookAuditInput = z.object({
  status_filter: z.string().max(4096).optional().describe("Filter by status: InService, Stopped, Failed, Pending, Updating, Deleting"),
  limit: z.number().optional().default(20).describe("Max notebook instances to return (default: 20)"),
});

export type SagemakerNotebookAuditParams = z.infer<typeof SagemakerNotebookAuditInput>;
