import { z } from "zod";
export const AccountStructureOverviewInput = z.object({
  limit: z.number().optional().default(50).describe("Max accounts to return (default: 50)"),
});
export type AccountStructureOverviewParams = z.infer<typeof AccountStructureOverviewInput>;
