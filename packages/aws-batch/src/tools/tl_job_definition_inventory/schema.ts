import { z } from "zod";

export const JobDefinitionInventoryInput = z.object({
  job_definition_name: z.string().max(256).optional(),
  status: z.string().max(256).optional(),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 job definitions"),
});

export type JobDefinitionInventoryParams = z.infer<typeof JobDefinitionInventoryInput>;
