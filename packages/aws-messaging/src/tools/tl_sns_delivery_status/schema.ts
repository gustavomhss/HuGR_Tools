import { z } from "zod";

export const SnsDeliveryStatusInput = z.object({
  topic_arn: z.string().describe("SNS topic ARN"),
});

export type SnsDeliveryStatusParams = z.infer<typeof SnsDeliveryStatusInput>;
