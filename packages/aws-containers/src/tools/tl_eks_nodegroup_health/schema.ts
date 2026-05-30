import { z } from "zod";

export const EksNodegroupHealthInput = z.object({
  cluster: z.string().max(1024).describe("EKS cluster name"),
  nodegroup: z.string().max(1024).optional().describe("Specific nodegroup name (optional — if omitted, shows all)"),
});

export type EksNodegroupHealthParams = z.infer<typeof EksNodegroupHealthInput>;
