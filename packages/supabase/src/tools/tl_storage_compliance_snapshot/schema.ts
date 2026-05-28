import { z } from "zod";

export const StorageComplianceSnapshotInput = z.object({
  project_ref: z
    .string()
    .describe(
      "The unique reference identifier of the Supabase project whose storage compliance snapshot is being retrieved.",
    ),
});

export type StorageComplianceSnapshotParams = z.infer<typeof StorageComplianceSnapshotInput>;
