import { z } from "zod";

export const PaymentLinkRevenueAttributionInput = z.object({
  created_gte: z.number().describe(
    "UNIX timestamp (seconds since epoch) for the inclusive start of the checkout session analysis window",
  ),
  created_lte: z.number().describe(
    "UNIX timestamp (seconds since epoch) for the inclusive end of the checkout session analysis window",
  ),
  active_only: z.boolean().optional().default(true).describe(
    "When true, fetches only active payment links for the attribution map. Inactive link IDs may still appear in session data.",
  ),
  currency: z.string().max(256).optional().describe(
    "ISO 4217 lowercase currency code to filter checkout sessions (e.g. 'usd'). When null, all currencies are included.",
  ),
  limit: z.number().optional().default(100).describe(
    "Maximum number of records per API page (1-100). Use 100 for high-volume accounts to minimize pagination rounds.",
  ),
}).strict();

export type PaymentLinkRevenueAttributionParams = z.infer<typeof PaymentLinkRevenueAttributionInput>;
