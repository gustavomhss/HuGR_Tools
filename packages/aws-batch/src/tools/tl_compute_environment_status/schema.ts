import { z } from "zod";

export const ComputeEnvironmentStatusInput = z.object({
  compute_environments: z.array(z.string().max(100)).optional(),
});

export type ComputeEnvironmentStatusParams = z.infer<typeof ComputeEnvironmentStatusInput>;
