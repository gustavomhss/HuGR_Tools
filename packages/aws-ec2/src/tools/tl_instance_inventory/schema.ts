import { z } from "zod";

export const InstanceInventoryInput = z.object({
  instance_ids: z.array(z.string().max(100)).optional().describe("Filter by specific instance IDs"),
  state_filter: z.string().max(4096).optional().describe("Filter by state: running, stopped, terminated, pending, shutting-down"),
  limit: z.number().optional().default(50).describe("Max instances to return (default: 50)"),
  cursor: z.string().max(1024).optional().describe("Continuation token from a prior truncated call to page beyond 10,000 items"),
});

export type InstanceInventoryParams = z.infer<typeof InstanceInventoryInput>;
