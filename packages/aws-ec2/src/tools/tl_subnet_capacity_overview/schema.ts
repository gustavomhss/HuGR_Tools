import { z } from "zod";

export const SubnetCapacityOverviewInput = z.object({
  vpc_id: z.string().optional().describe("Filter subnets by VPC ID"),
});

export type SubnetCapacityOverviewParams = z.infer<typeof SubnetCapacityOverviewInput>;
