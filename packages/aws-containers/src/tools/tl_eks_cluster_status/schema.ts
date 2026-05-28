import { z } from "zod";

export const EksClusterStatusInput = z.object({
  cluster: z.string().describe("EKS cluster name"),
});

export type EksClusterStatusParams = z.infer<typeof EksClusterStatusInput>;
