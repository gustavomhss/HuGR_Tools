import { z } from "zod";

export const JobDefinitionInventoryInput = z.object({
  job_definition_name: z.string().max(256).optional().describe("Filter by job definition name; returns all revisions of that definition when provided"),
  cursor: z.string().optional().describe("Pagination cursor (nextToken from a previous response) to fetch the next page of results"),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional().describe("Filter by job definition status (default: ACTIVE)"),
});

export type JobDefinitionInventoryParams = z.infer<typeof JobDefinitionInventoryInput>;
