import { z } from "zod";

export const LoadBalancerHealthInput = z.object({
  load_balancer_arn: z.string().optional().describe("Specific LB ARN to inspect (optional, lists all if omitted)"),
});

export type LoadBalancerHealthParams = z.infer<typeof LoadBalancerHealthInput>;
