import { z } from "zod";

export const EksAddonInventoryInput = z.object({
  cluster: z.string().max(1024).describe("EKS cluster name"),
});

export type EksAddonInventoryParams = z.infer<typeof EksAddonInventoryInput>;
