import { z } from "zod";

export const EksNodegroupHealthInput = z.object({
  cluster: z.string().describe("EKS cluster name"),
  nodegroup: z.string().optional().describe("Specific nodegroup name (optional — if omitted, shows all)"),
});

export type EksNodegroupHealthParams = z.infer<typeof EksNodegroupHealthInput>;
