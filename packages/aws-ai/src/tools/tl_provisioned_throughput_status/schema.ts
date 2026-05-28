import { z } from "zod";
export const ProvisionedThroughputStatusInput = z.object({
  limit: z.number().optional().default(20).describe("Max entries to return (default: 20)"),
});
export type ProvisionedThroughputStatusParams = z.infer<typeof ProvisionedThroughputStatusInput>;
