import { z } from "zod";

export const TaxDisputeAuditInput = z.object({
  invoice_id: z
    .string().max(1024)
    .describe("The Stripe invoice ID for the invoice under dispute (e.g. in_1ABCDef...)"),
  tax_transaction_id: z
    .string().max(1024)
    .describe(
      "The Stripe Tax transaction ID associated with the disputed invoice (e.g. tax_1ABCDef...)",
    ),
}).strict();

export type TaxDisputeAuditParams = z.infer<typeof TaxDisputeAuditInput>;
