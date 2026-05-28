import { z } from "zod";

export const TransitGatewayTopologyInput = z.object({
  transit_gateway_id: z.string().optional().describe("Specific TGW ID to inspect (optional, lists all if omitted)"),
});

export type TransitGatewayTopologyParams = z.infer<typeof TransitGatewayTopologyInput>;
