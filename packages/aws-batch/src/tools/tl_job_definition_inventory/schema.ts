import { z } from "zod";

export const JobDefinitionInventoryInput = z.object({
  job_definition_name: z.string().optional(),
  status: z.string().optional(),
});

export type JobDefinitionInventoryParams = z.infer<typeof JobDefinitionInventoryInput>;
