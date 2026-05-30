import { z } from "zod";

export const ApiGatewayStageDriftInput = z.object({
  rest_api_id: z.string().max(1024).describe("REST API ID"),
});

export type ApiGatewayStageDriftParams = z.infer<typeof ApiGatewayStageDriftInput>;
