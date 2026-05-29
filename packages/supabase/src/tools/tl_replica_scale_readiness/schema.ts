import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const ReplicaScaleReadinessInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference identifier (e.g. 'abcdefghijklmnop') for which to assess read replica scale-up readiness.",
  ),
}).strict();

export type ReplicaScaleReadinessParams = z.infer<typeof ReplicaScaleReadinessInput>;
