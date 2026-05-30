import { z } from "zod";

export const SepaFlowValidatorInput = z.object({
  customer_id: z
    .string().max(1024)
    .describe("The Stripe customer ID whose SEPA mandate flow should be validated"),
  setup_intent_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Specific SetupIntent ID to inspect directly; if provided the LIST call result is used only for context and this ID drives the GET_ONE call",
    ),
  limit: z
    .number()
    .optional()
    .default(5)
    .describe(
      "Maximum number of SetupIntents to retrieve in the list call and PaymentIntents to scan for off-session usage",
    ),
}).strict();

export type SepaFlowValidatorParams = z.infer<typeof SepaFlowValidatorInput>;
