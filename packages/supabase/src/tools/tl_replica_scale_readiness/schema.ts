import { z } from "zod";

export const ReplicaScaleReadinessInput = z.object({
  project_ref: z
    .string()
    .describe(
      "The Supabase project reference identifier (e.g. 'abcdefghijklmnop') for which to assess read replica scale-up readiness.",
    ),
});

export type ReplicaScaleReadinessParams = z.infer<typeof ReplicaScaleReadinessInput>;
