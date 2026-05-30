import { z } from "zod";

export const TopicSubscriptionAuditInput = z.object({
  topic_arn: z.string().max(1024).describe("SNS topic ARN"),
});

export type TopicSubscriptionAuditParams = z.infer<typeof TopicSubscriptionAuditInput>;
