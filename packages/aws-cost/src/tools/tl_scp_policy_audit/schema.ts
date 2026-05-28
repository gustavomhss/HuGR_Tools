import { z } from "zod";
export const SCPPolicyAuditInput = z.object({
  limit: z.number().optional().default(20).describe("Max policies to return (default: 20)"),
});
export type SCPPolicyAuditParams = z.infer<typeof SCPPolicyAuditInput>;
