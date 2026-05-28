import { z } from "zod";

export const ApiGatewayStageDriftInput = z.object({
  rest_api_id: z.string().describe("REST API ID"),
});

export type ApiGatewayStageDriftParams = z.infer<typeof ApiGatewayStageDriftInput>;
