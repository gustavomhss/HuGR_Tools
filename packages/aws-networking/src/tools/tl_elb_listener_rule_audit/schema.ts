import { z } from "zod";

export const ElbListenerRuleAuditInput = z.object({
  load_balancer_arn: z.string().describe("Load balancer ARN"),
});

export type ElbListenerRuleAuditParams = z.infer<typeof ElbListenerRuleAuditInput>;
