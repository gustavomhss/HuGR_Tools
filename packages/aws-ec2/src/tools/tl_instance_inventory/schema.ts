import { z } from "zod";

export const InstanceInventoryInput = z.object({
  instance_ids: z.array(z.string()).optional().describe("Filter by specific instance IDs"),
  state_filter: z.string().optional().describe("Filter by state: running, stopped, terminated, pending, shutting-down"),
  limit: z.number().optional().default(50).describe("Max instances to return (default: 50)"),
});

export type InstanceInventoryParams = z.infer<typeof InstanceInventoryInput>;
