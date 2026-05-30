import { z } from "zod";

export const ComputeEnvironmentStatusInput = z.object({
  compute_environments: z.array(z.string()).optional().describe("Compute environment names or ARNs to scope the query; omit to retrieve status for all environments in the account"),
});

export type ComputeEnvironmentStatusParams = z.infer<typeof ComputeEnvironmentStatusInput>;
