import { z } from "zod";

export const ApiGatewayInventoryInput = z.object({
  limit: z.number().optional().describe("Max APIs to return (default: 50)"),
});

export type ApiGatewayInventoryParams = z.infer<typeof ApiGatewayInventoryInput>;
