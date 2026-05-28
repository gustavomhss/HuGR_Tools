import { z } from "zod";

export const AccessPostureSnapshotInput = z.object({
  project_ref: z
    .string()
    .describe(
      "The unique reference ID of the Supabase project (short alphanumeric string, e.g. 'abcxyzfoobar'). Used as the {ref} path parameter in all project-scoped API calls.",
    ),
});

export type AccessPostureSnapshotParams = z.infer<typeof AccessPostureSnapshotInput>;
