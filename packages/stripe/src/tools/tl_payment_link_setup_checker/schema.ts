import { z } from "zod";

export const PaymentLinkSetupCheckerInput = z.object({
  payment_link_id: z
    .string().max(1024)
    .describe(
      "The ID of the payment link to validate before campaign launch (e.g., plink_xxx)",
    ),
  active_only: z
    .boolean()
    .optional()
    .default(true)
    .describe("When true, lists only active shipping rates in the catalog lookup"),
  links_limit: z
    .number()
    .optional()
    .default(20)
    .describe(
      "Maximum number of payment links to scan when checking for duplicates",
    ),
}).strict();

export type PaymentLinkSetupCheckerParams = z.infer<typeof PaymentLinkSetupCheckerInput>;
