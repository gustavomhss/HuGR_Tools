import { z } from "zod";

export const GlueJobInventoryInput = z.object({
  limit: z.number().optional().default(50).describe("Max jobs to return (default: 50)"),
  name_filter: z.string().optional().describe("Filter jobs by name substring"),
  cursor: z.string().optional().describe("Continuation token from a prior truncated call to page beyond 1,000 jobs"),
});

export type GlueJobInventoryParams = z.infer<typeof GlueJobInventoryInput>;
