import { z } from "zod";

export const SqsQueueInventoryInput = z.object({
  queue_name_prefix: z.string().max(1024).optional().describe("Queue name prefix filter"),
});

export type SqsQueueInventoryParams = z.infer<typeof SqsQueueInventoryInput>;
