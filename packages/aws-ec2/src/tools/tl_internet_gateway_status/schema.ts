import { z } from "zod";

export const InternetGatewayStatusInput = z.object({
  vpc_id: z.string().optional().describe("Filter by attached VPC ID"),
});

export type InternetGatewayStatusParams = z.infer<typeof InternetGatewayStatusInput>;
