import { z } from "zod";

export const JobDefinitionInventoryInput = z.object({
  job_definition_name: z.string().optional().describe("Filter by job definition name; returns all revisions of that definition when provided"),
  status: z.string().optional().describe("Filter by registration status — ACTIVE or INACTIVE; omit to return definitions in all states"),
  cursor: z.string().optional().describe("Continuation token from a prior truncated call to page beyond 1,000 job definitions"),
});

export type JobDefinitionInventoryParams = z.infer<typeof JobDefinitionInventoryInput>;
