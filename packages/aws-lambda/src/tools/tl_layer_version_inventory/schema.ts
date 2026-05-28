import { z } from "zod";

export const LayerVersionInventoryInput = z.object({
  layer_name: z.string().describe("Layer name or ARN"),
  compatible_runtime: z.string().optional().describe("Filter by compatible runtime"),
  limit: z.number().optional().default(20).describe("Max versions to return (default: 20)"),
});

export type LayerVersionInventoryParams = z.infer<typeof LayerVersionInventoryInput>;
