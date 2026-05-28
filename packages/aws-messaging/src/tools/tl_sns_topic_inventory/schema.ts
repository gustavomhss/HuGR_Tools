import { z } from "zod";

export const SnsTopicInventoryInput = z.object({
  max_topics: z.number().optional().describe("Max topics to return (default: 50)"),
});

export type SnsTopicInventoryParams = z.infer<typeof SnsTopicInventoryInput>;
