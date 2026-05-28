import { z } from "zod";

export const ApiGatewayUsageAnalysisInput = z.object({
  rest_api_id: z.string().optional().describe("REST API ID (optional)"),
});

export type ApiGatewayUsageAnalysisParams = z.infer<typeof ApiGatewayUsageAnalysisInput>;
