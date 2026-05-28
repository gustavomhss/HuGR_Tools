import { z } from "zod";

export const SchedulingPolicyAuditInput = z.object({
  arns: z.array(z.string()).optional(),
});

export type SchedulingPolicyAuditParams = z.infer<typeof SchedulingPolicyAuditInput>;
