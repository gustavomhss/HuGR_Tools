import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const StorageComplianceSnapshotInput = z.object({
  project_ref: projectRefSchema.describe(
    "The unique reference identifier of the Supabase project whose storage compliance snapshot is being retrieved.",
  ),
}).strict();

export type StorageComplianceSnapshotParams = z.infer<typeof StorageComplianceSnapshotInput>;
