import { z } from "zod";

export const MskClusterHealthInput = z.object({
  cluster_arn: z.string().optional().describe("MSK cluster ARN. If omitted, lists all clusters with summary health."),
});

export type MskClusterHealthParams = z.infer<typeof MskClusterHealthInput>;
