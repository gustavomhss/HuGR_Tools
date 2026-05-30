import { z } from "zod";

export const PaymentCardAttributionInput = z.object({
  customer_id: z.string().max(1024).describe(
    "Stripe customer ID (cus_xxx) for the customer involved in the card attribution dispute",
  ),
  charge_id: z.string().max(1024).describe(
    "Stripe charge ID (ch_xxx or py_xxx) for the specific disputed charge to attribute to a payment method",
  ),
  card_update_timestamp: z.number().optional().describe(
    "Unix timestamp (seconds since epoch) when the customer claims they updated their card — enables pre/post-update verdict determination",
  ),
  limit: z.number().optional().default(20).describe(
    "Number of recent charges to include in the context timeline table (1–100)",
  ),
}).strict();

export type PaymentCardAttributionParams = z.infer<typeof PaymentCardAttributionInput>;
