import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const PgsodiumEncryptionAuditInput = z.object({
  project_ref: projectRefSchema.describe(
    "The unique project reference identifier (ref) for the Supabase project to audit",
  ),
}).strict();

export type PgsodiumEncryptionAuditParams = z.infer<typeof PgsodiumEncryptionAuditInput>;
