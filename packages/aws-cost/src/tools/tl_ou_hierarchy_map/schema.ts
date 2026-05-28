import { z } from "zod";
export const OUHierarchyMapInput = z.object({
  parent_id: z.string().optional().describe("Root or parent OU ID. If omitted, starts from organization root."),
});
export type OUHierarchyMapParams = z.infer<typeof OUHierarchyMapInput>;
