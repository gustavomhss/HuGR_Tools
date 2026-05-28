import { z } from "zod";

export const SqsQueueInventoryInput = z.object({
  queue_name_prefix: z.string().optional().describe("Queue name prefix filter"),
});

export type SqsQueueInventoryParams = z.infer<typeof SqsQueueInventoryInput>;
