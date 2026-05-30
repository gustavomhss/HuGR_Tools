import { z } from "zod";

export const NatGatewayOverviewInput = z.object({
  vpc_id: z.string().max(1024).optional().describe("Filter NAT gateways by VPC ID"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 1,000 gateways"),
});

export type NatGatewayOverviewParams = z.infer<typeof NatGatewayOverviewInput>;
