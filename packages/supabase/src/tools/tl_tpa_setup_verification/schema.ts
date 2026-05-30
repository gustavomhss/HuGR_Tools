import { z } from "zod";

export const TpaSetupVerificationInput = z.object({
  ref: z
    .string().max(256)
    .describe(
      "Supabase project reference ID that scopes all project-level API calls (e.g., abcdefghijkl)",
    ),
  provider_type: z
    .string().max(1024)
    .describe(
      "Type of external auth provider to verify: 'firebase' for ThirdPartyAuth JWT passthrough integrations, or 'oidc' for CustomOAuthProvider OIDC registrations",
    ),
  provider_name: z
    .string().max(256)
    .optional()
    .describe(
      "Name or display label of the provider to filter existing registrations and check for naming conflicts among current entries",
    ),
  provider_id: z
    .string().max(1024)
    .optional()
    .describe(
      "ID or identifier of the newly created provider record for post-creation credential field verification (TPA UUID for firebase mode, string identifier for oidc mode)",
    ),
  audit_lookback_hours: z
    .number()
    .optional()
    .default(24)
    .describe(
      "Number of hours of audit log history to retrieve for post-creation authentication event confirmation (applied client-side)",
    ),
}).strict();

export type TpaSetupVerificationParams = z.infer<typeof TpaSetupVerificationInput>;
