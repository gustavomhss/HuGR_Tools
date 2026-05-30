import { z } from "zod";

export const JobDefinitionInventoryInput = z.object({
  job_definition_name: z.string().max(256).optional().describe("Filter by job definition name; returns all revisions of that definition when provided"),
});

export type JobDefinitionInventoryParams = z.infer<typeof JobDefinitionInventoryInput>;
