import { z } from "zod";
export const KnowledgeBaseInventoryInput = z.object({
  limit: z.number().optional().default(20).describe("Max knowledge bases to return (default: 20)"),
});
export type KnowledgeBaseInventoryParams = z.infer<typeof KnowledgeBaseInventoryInput>;
