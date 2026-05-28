import { z } from "zod";

export const MskTopicConfigInput = z.object({
  cluster_arn: z.string().describe("MSK cluster ARN to list configurations"),
});

export type MskTopicConfigParams = z.infer<typeof MskTopicConfigInput>;
