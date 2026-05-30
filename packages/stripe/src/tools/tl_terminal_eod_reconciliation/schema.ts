import { z } from "zod";

export const TerminalEodReconciliationInput = z.object({
  location_id: z
    .string().max(1024)
    .describe(
      "The Stripe Terminal location ID (loc_...) whose readers and transactions to reconcile for the given date",
    ),
  date: z
    .string().max(1024)
    .describe(
      "The EOD date in YYYY-MM-DD format used to define the reconciliation window (midnight UTC to midnight UTC of the following day)",
    ),
  register_total: z
    .number()
    .describe(
      "The POS register total in smallest currency unit (e.g., cents for USD) as reported by the in-store system for comparison against Stripe totals",
    ),
  currency: z
    .string().max(256)
    .optional()
    .default("usd")
    .describe(
      "ISO 4217 lowercase currency code to filter charges (e.g., 'usd'). Only charges in this currency are included in the Stripe total computation.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of records to retrieve per entity list call (1–100). Applies to Terminal readers, PaymentIntents, and Charges list calls.",
    ),
}).strict();

export type TerminalEodReconciliationParams = z.infer<typeof TerminalEodReconciliationInput>;
