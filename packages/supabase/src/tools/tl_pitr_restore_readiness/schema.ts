import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const PitrRestoreReadinessInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference ID (e.g. 'abcdefghijkl'). Used as the scoping key for all three API calls.",
  ),
  target_restore_time: z
    .string().max(1024)
    .nullable()
    .optional()
    .describe(
      "ISO 8601 timestamp for the desired PITR restore target (e.g. '2026-03-18T10:00:00Z'). When provided, validated against the available backup window.",
    ),
}).strict();

export type PitrRestoreReadinessParams = z.infer<typeof PitrRestoreReadinessInput>;
