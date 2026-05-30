import { z } from "zod";

export const StackInventoryInput = z.object({
  status_filter: z.string().max(4096).optional().describe("Filter by stack status (e.g., CREATE_COMPLETE, UPDATE_COMPLETE, DELETE_FAILED)"),
  limit: z.number().optional().default(50).describe("Max stacks to return (default: 50)"),
});

export type StackInventoryParams = z.infer<typeof StackInventoryInput>;
