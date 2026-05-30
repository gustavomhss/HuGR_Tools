import { z } from "zod";

export const SchedulingPolicyAuditInput = z.object({
  arns: z.array(z.string()).optional().describe("ARNs of specific Batch scheduling policies to audit; omit to list and evaluate all scheduling policies in the account"),
});

export type SchedulingPolicyAuditParams = z.infer<typeof SchedulingPolicyAuditInput>;
