import { z } from "zod";

export const ApiGatewayUsageAnalysisInput = z.object({
  rest_api_id: z.string().max(1024).optional().describe("REST API ID (optional)"),
});

export type ApiGatewayUsageAnalysisParams = z.infer<typeof ApiGatewayUsageAnalysisInput>;
