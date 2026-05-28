import { z } from "zod";

export const RepositoryInventoryInput = z.object({
  repository_name: z.string().optional().describe("Specific CodeCommit repository name (optional, lists all if omitted)"),
});

export type RepositoryInventoryParams = z.infer<typeof RepositoryInventoryInput>;
