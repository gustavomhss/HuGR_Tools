import { z } from "zod";

export const SqsConsumerHealthInput = z.object({
  queue_url: z.string().max(2048).describe("SQS queue URL"),
});

export type SqsConsumerHealthParams = z.infer<typeof SqsConsumerHealthInput>;
