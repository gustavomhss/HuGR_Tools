import { z } from "zod";

export const GlueJobInventoryInput = z.object({
  limit: z.number().optional().default(50).describe("Max jobs to return (default: 50)"),
  name_filter: z.string().optional().describe("Filter jobs by name substring"),
});

export type GlueJobInventoryParams = z.infer<typeof GlueJobInventoryInput>;
