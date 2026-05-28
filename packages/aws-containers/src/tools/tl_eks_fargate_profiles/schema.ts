import { z } from "zod";

export const EksFargateProfilesInput = z.object({
  cluster: z.string().describe("EKS cluster name"),
});

export type EksFargateProfilesParams = z.infer<typeof EksFargateProfilesInput>;
