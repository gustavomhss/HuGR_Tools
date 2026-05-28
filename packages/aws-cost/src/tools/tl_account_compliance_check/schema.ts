import { z } from "zod";
export const AccountComplianceCheckInput = z.object({
  limit: z.number().optional().default(20).describe("Max accounts to check (default: 20)"),
});
export type AccountComplianceCheckParams = z.infer<typeof AccountComplianceCheckInput>;
