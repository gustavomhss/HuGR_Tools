import { z } from "zod";

export const NatGatewayOverviewInput = z.object({
  vpc_id: z.string().optional().describe("Filter NAT gateways by VPC ID"),
});

export type NatGatewayOverviewParams = z.infer<typeof NatGatewayOverviewInput>;
