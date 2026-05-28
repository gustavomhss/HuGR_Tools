import { z } from "zod";

export const TopicSubscriptionAuditInput = z.object({
  topic_arn: z.string().describe("SNS topic ARN"),
});

export type TopicSubscriptionAuditParams = z.infer<typeof TopicSubscriptionAuditInput>;
