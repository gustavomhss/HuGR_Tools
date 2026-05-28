import { z } from "zod";

export const EcsTaskDefinitionInventoryInput = z.object({
  family: z.string().optional().describe("Task definition family to filter by"),
  limit: z.number().optional().default(20).describe("Max task definitions to return (default: 20)"),
});

export type EcsTaskDefinitionInventoryParams = z.infer<typeof EcsTaskDefinitionInventoryInput>;
