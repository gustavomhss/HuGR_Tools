import { z } from "zod";

export const JobDefinitionInventoryInput = z.object({
  job_definition_name: z.string().optional(),
  status: z.string().optional(),
  cursor: z.string().optional().describe("Continuation token from a prior truncated call to page beyond 1,000 job definitions"),
});

export type JobDefinitionInventoryParams = z.infer<typeof JobDefinitionInventoryInput>;
