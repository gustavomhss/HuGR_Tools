import { z } from "zod";

export const InstanceStatusCheckInput = z.object({
  instance_ids: z.array(z.string().max(100)).optional().describe("Filter by specific instance IDs"),
  include_all: z.boolean().optional().default(true).describe("Include stopped/terminated instances (default: true)"),
});

export type InstanceStatusCheckParams = z.infer<typeof InstanceStatusCheckInput>;
