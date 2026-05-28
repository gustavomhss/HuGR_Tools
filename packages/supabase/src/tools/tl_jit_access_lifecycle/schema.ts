import { z } from "zod";

export const JitAccessLifecycleInput = z.object({
  project_ref: z
    .string()
    .describe(
      "The Supabase project reference (short alphanumeric ref) used to scope all JIT and config API calls.",
    ),
  mode: z
    .string()
    .describe(
      "Execution mode controlling the ADAPTIVE flow: 'grant' for identity verification before granting access, 'revoke' for active grant classification before revocation.",
    ),
  user_email: z
    .string()
    .optional()
    .describe(
      "Email address of the user to look up during grant-mode identity verification. Used as filter on /auth/admin/users.",
    ),
  user_id: z
    .string()
    .optional()
    .describe(
      "Direct Auth user UUID for targeted lookup. Bypasses email-based search when provided; also used in revoke mode to target a specific grant.",
    ),
});

export type JitAccessLifecycleParams = z.infer<typeof JitAccessLifecycleInput>;
