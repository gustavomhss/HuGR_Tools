import { z } from "zod";

export const CardCancellationVerifierInput = z.object({
  cardholder_id: z
    .string().max(1024)
    .describe(
      "Stripe cardholder ID (ich_xxx) of the terminated employee whose issued cards must be audited for cancellation compliance",
    ),
  card_id: z
    .string().max(1024)
    .describe(
      "Stripe card ID (ic_xxx) of the specific issued card to verify for cancellation status and pending authorization clearance",
    ),
  recent_auth_limit: z
    .number()
    .optional()
    .default(10)
    .describe(
      "Number of recent authorizations to include in the audit history context section (max 100)",
    ),
}).strict();

export type CardCancellationVerifierParams = z.infer<typeof CardCancellationVerifierInput>;
