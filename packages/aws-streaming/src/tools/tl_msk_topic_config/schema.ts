import { z } from "zod";

export const MskTopicConfigInput = z.object({
  cluster_arn: z.string().max(1024).describe("MSK cluster ARN to list configurations"),
});

export type MskTopicConfigParams = z.infer<typeof MskTopicConfigInput>;
