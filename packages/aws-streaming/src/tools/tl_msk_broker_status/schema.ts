import { z } from "zod";

export const MskBrokerStatusInput = z.object({
  cluster_arn: z.string().describe("MSK cluster ARN to list broker nodes"),
});

export type MskBrokerStatusParams = z.infer<typeof MskBrokerStatusInput>;
