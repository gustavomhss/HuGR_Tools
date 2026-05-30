import { z } from "zod";

export const EcsTaskDefinitionInventoryInput = z.object({
  family: z.string().max(1024).optional().describe("Task definition family to filter by"),
  limit: z.number().optional().default(20).describe("Max task definitions to return (default: 20)"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 task definitions"),
});

export type EcsTaskDefinitionInventoryParams = z.infer<typeof EcsTaskDefinitionInventoryInput>;
