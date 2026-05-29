import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const AccessPostureSnapshotInput = z.object({
  project_ref: projectRefSchema.describe(
    "The unique reference ID of the Supabase project (short alphanumeric string, e.g. 'abcxyzfoobar'). Used as the {ref} path parameter in all project-scoped API calls.",
  ),
}).strict();

export type AccessPostureSnapshotParams = z.infer<typeof AccessPostureSnapshotInput>;
