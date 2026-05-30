import { z } from "zod";

export const ElbSecurityPolicyAuditInput = z.object({
  load_balancer_arn: z.string().max(1024).describe("Load balancer ARN"),
});

export type ElbSecurityPolicyAuditParams = z.infer<typeof ElbSecurityPolicyAuditInput>;
