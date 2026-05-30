import { z } from "zod";

export const SubnetCapacityOverviewInput = z.object({
  vpc_id: z.string().max(1024).optional().describe("Filter subnets by VPC ID"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 subnets"),
});

export type SubnetCapacityOverviewParams = z.infer<typeof SubnetCapacityOverviewInput>;
