import { z } from "zod";

export const PgsodiumEncryptionAuditInput = z.object({
  project_ref: z
    .string()
    .describe(
      "The unique project reference identifier (ref) for the Supabase project to audit",
    ),
});

export type PgsodiumEncryptionAuditParams = z.infer<typeof PgsodiumEncryptionAuditInput>;
