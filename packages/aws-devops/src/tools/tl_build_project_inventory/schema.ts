import { z } from "zod";

export const BuildProjectInventoryInput = z.object({
  max_projects: z.number().optional().describe("Max projects to return (default: 50)"),
});

export type BuildProjectInventoryParams = z.infer<typeof BuildProjectInventoryInput>;
