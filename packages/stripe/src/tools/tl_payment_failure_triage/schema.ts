import { z } from "zod";

export const PaymentFailureTriageInput = z.object({
  created_gte: z
    .number()
    .describe(
      "Start of the incident window as a Unix timestamp (seconds since epoch). Filters charges and payment_intents created at or after this time.",
    ),
  created_lte: z
    .number()
    .nullable()
    .optional()
    .default(null)
    .describe(
      "End of the incident window as a Unix timestamp (seconds since epoch). If omitted, defaults to the current time at call execution.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of charges and payment_intents to retrieve per entity list call. Must be between 1 and 100.",
    ),
  currency: z
    .string().max(256)
    .nullable()
    .optional()
    .default(null)
    .describe(
      "ISO 4217 lowercase currency code (e.g. 'usd', 'eur') to restrict charges and payment_intents to a single currency.",
    ),
}).strict();

export type PaymentFailureTriageParams = z.infer<typeof PaymentFailureTriageInput>;
