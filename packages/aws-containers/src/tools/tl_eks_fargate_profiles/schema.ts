import { z } from "zod";

export const EksFargateProfilesInput = z.object({
  cluster: z.string().max(1024).describe("EKS cluster name"),
});

export type EksFargateProfilesParams = z.infer<typeof EksFargateProfilesInput>;
