import { z } from "zod";

export const EksAddonInventoryInput = z.object({
  cluster: z.string().describe("EKS cluster name"),
});

export type EksAddonInventoryParams = z.infer<typeof EksAddonInventoryInput>;
